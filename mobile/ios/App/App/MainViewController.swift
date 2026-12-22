import Capacitor
import CryptoKit
import SafariServices
import UniformTypeIdentifiers
import Security
import UIKit
import Vision

// The bridge view controller named in Main.storyboard. Plugins that come from
// pods register themselves; the ones written in this app are added here.
class MainViewController: CAPBridgeViewController {

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AppLockPlugin())
        bridge?.registerPluginInstance(ServerCertificatePlugin())
        bridge?.registerPluginInstance(SecretStorePlugin())
        bridge?.registerPluginInstance(TextReaderPlugin())
        bridge?.registerPluginInstance(BankBrowserPlugin())
        bridge?.registerPluginInstance(FolderPlugin())
    }

}

// Lets the app reach a sync server over https when its certificate is
// self-signed (or otherwise not trusted by the device). Safari offers "visit
// this website" for such a certificate; a web view has no equivalent and fails
// the request instead.
//
// Loopback hosts are always trusted: those connections never leave the device,
// so there is no network path for anyone to intercept.
//
// For any other host the certificate is refused until the user accepts it on
// the "connect to a server" screen, which shows them its fingerprint. Only
// that exact certificate is then accepted, and only for that host and port: a
// different certificate there is refused again until the user accepts it too.
// Certificates the device already trusts never reach this code path.
@objc(ServerCertificatePlugin)
class ServerCertificatePlugin: CAPPlugin, CAPBridgedPlugin {

    let identifier = "ServerCertificatePlugin"
    let jsName = "ServerCertificate"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getRejectedCertificate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trustCertificate", returnType: CAPPluginReturnPromise)
    ]

    private static let loopbackHosts: Set<String> = ["localhost", "127.0.0.1", "::1"]
    private static let trustedCertificatesKey = "trustedServerCertificates"

    // The fingerprint of the certificate last refused for each "host:port".
    // Written on the main thread, read from plugin calls.
    private var rejectedFingerprints: [String: String] = [:]
    private let lock = NSLock()

    private var trustedFingerprints: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: Self.trustedCertificatesKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: Self.trustedCertificatesKey) }
    }

    override func handleWKWebViewURLAuthenticationChallenge(_ challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) -> Bool {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = space.serverTrust else {
            return false
        }
        if Self.loopbackHosts.contains(space.host.lowercased()) {
            completionHandler(.useCredential, URLCredential(trust: trust))
            return true
        }
        let server = Self.serverKey(host: space.host, port: space.port)
        // Checking the certificate can wait on the network, so it is kept off
        // the main thread, which this is called on.
        DispatchQueue.global(qos: .userInitiated).async {
            // A certificate the device trusts gets the normal handling.
            let fingerprint = SecTrustEvaluateWithError(trust, nil) ? nil : Self.fingerprint(of: trust)
            DispatchQueue.main.async {
                if let fingerprint = fingerprint, self.trustedFingerprints[server] == fingerprint {
                    completionHandler(.useCredential, URLCredential(trust: trust))
                    return
                }
                if let fingerprint = fingerprint {
                    self.lock.lock()
                    self.rejectedFingerprints[server] = fingerprint
                    self.lock.unlock()
                }
                completionHandler(.performDefaultHandling, nil)
            }
        }
        return true
    }

    // Resolves with the fingerprint of the certificate that was last refused
    // for the server at "url", or with nothing if none was.
    @objc func getRejectedCertificate(_ call: CAPPluginCall) {
        if let server = Self.serverKey(url: call.getString("url")),
           let fingerprint = rejectedFingerprint(for: server) {
            call.resolve(["fingerprint": fingerprint])
        } else {
            call.resolve([:])
        }
    }

    // Only a certificate the server actually presented can be trusted, so the
    // fingerprint has to be the one that was refused.
    @objc func trustCertificate(_ call: CAPPluginCall) {
        guard let server = Self.serverKey(url: call.getString("url")),
              let fingerprint = call.getString("fingerprint"),
              rejectedFingerprint(for: server) == fingerprint else {
            call.reject("The server did not present this certificate")
            return
        }
        trustedFingerprints[server] = fingerprint
        call.resolve()
    }

    private func rejectedFingerprint(for server: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        return rejectedFingerprints[server]
    }

    private static func serverKey(host: String, port: Int) -> String {
        return "\(host.lowercased()):\(port)"
    }

    private static func serverKey(url: String?) -> String? {
        guard let url = url, let components = URLComponents(string: url),
              components.scheme?.lowercased() == "https",
              let host = components.host, !host.isEmpty else {
            return nil
        }
        return serverKey(host: host, port: components.port ?? 443)
    }

    // SHA-256 of the server's own (leaf) certificate, written the way
    // `openssl x509 -fingerprint -sha256` prints it.
    private static func fingerprint(of trust: SecTrust) -> String? {
        guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let certificate = chain.first else {
            return nil
        }
        let data = SecCertificateCopyData(certificate) as Data
        return SHA256.hash(data: data).map { String(format: "%02X", $0) }.joined(separator: ":")
    }

}

// Keeps small secrets (the assistant's API key) in the iOS Keychain, out of
// the web view's storage. Items are readable only on this device and only
// after it has been unlocked once since starting.
@objc(SecretStorePlugin)
class SecretStorePlugin: CAPPlugin, CAPBridgedPlugin {

    let identifier = "SecretStorePlugin"
    let jsName = "SecretStore"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    private static let service = "app.budgetier.secrets"

    private func query(_ key: String) -> [String: Any] {
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: key
        ]
    }

    @objc func get(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty else {
            call.reject("\"key\" is required")
            return
        }
        var search = query(key)
        search[kSecReturnData as String] = true
        search[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(search as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data, let value = String(data: data, encoding: .utf8) {
            call.resolve(["value": value])
        } else {
            call.resolve([:])
        }
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty, let value = call.getString("value") else {
            call.reject("\"key\" and \"value\" are required")
            return
        }
        SecItemDelete(query(key) as CFDictionary)
        var item = query(key)
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecSuccess {
            call.resolve()
        } else {
            call.reject("Couldn't keep the value in the Keychain (\(status))")
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty else {
            call.reject("\"key\" is required")
            return
        }
        SecItemDelete(query(key) as CFDictionary)
        call.resolve()
    }

}

// Reads the text on a receipt photo with Apple's Vision, on the phone, so
// nothing is sent anywhere. Each line comes back with its place on the photo
// (fractions of its width and height, from the top left), so the app can put
// a label and its amount back on one row.
@objc(TextReaderPlugin)
class TextReaderPlugin: CAPPlugin, CAPBridgedPlugin {

    let identifier = "TextReaderPlugin"
    let jsName = "TextReader"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cleanup", returnType: CAPPluginReturnPromise)
    ]

    @objc func read(_ call: CAPPluginCall) {
        guard let data = call.getString("image").flatMap({ Data(base64Encoded: $0, options: .ignoreUnknownCharacters) }),
              let image = UIImage(data: data),
              let cgImage = image.cgImage else {
            call.reject("The photo couldn't be opened")
            return
        }
        let request = VNRecognizeTextRequest { request, error in
            if let error = error {
                call.reject(error.localizedDescription)
                return
            }
            let observations = request.results as? [VNRecognizedTextObservation] ?? []
            let lines: [[String: Any]] = observations.compactMap { observation in
                guard let best = observation.topCandidates(1).first else { return nil }
                // Vision measures from the bottom left.
                let box = observation.boundingBox
                return [
                    "text": best.string,
                    "x": Double(box.minX),
                    "y": Double(1 - box.maxY),
                    "w": Double(box.width),
                    "h": Double(box.height)
                ]
            }
            call.resolve(["lines": lines])
        }
        request.recognitionLevel = .accurate
        // Receipts are mostly names, codes and amounts, which "correction"
        // turns into dictionary words.
        request.usesLanguageCorrection = false
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                // The app turns the photo upright before sending it.
                try VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:]).perform([request])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    // Photos taken through the web view aren't kept by iOS, so there is
    // nothing to tidy up.
    @objc func cleanup(_ call: CAPPluginCall) {
        call.resolve()
    }
}

// Web pages the app sends people to (a bank's sign-in, SimpleFIN Bridge) open
// in Safari's view over the app, which keeps Safari's saved passwords. A bank
// sign-in ends on the sync server's page that opens actualbudget://localhost;
// the app then calls close() to take the page down.
@objc(BankBrowserPlugin)
class BankBrowserPlugin: CAPPlugin, CAPBridgedPlugin, SFSafariViewControllerDelegate {

    let identifier = "BankBrowserPlugin"
    let jsName = "BankBrowser"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise)
    ]

    private var safari: SFSafariViewController?

    @objc func open(_ call: CAPPluginCall) {
        guard let text = call.getString("url"), let url = URL(string: text),
              let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else {
            call.reject("Only web addresses can be opened.")
            return
        }
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.reject("The app isn't ready to show a page.")
                return
            }
            self.safari?.dismiss(animated: false)
            let page = SFSafariViewController(url: url)
            page.delegate = self
            page.dismissButtonStyle = .done
            self.safari = page
            presenter.present(page, animated: true)
            call.resolve()
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.safari?.dismiss(animated: true)
            self.safari = nil
            call.resolve()
        }
    }

    // Done tapped: the app stayed in front the whole time, so tell it the page closed.
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        safari = nil
        notifyListeners("browserFinished", data: [:])
    }
}

// A folder the person picks for their budget files (src/storage/folder.ts):
// On My iPhone, iCloud Drive, or any app with a Files extension. The picker
// gives access to that folder and everything in it; a bookmark kept in the
// app's Application Support folder (which iOS doesn't clear when space runs
// low, unlike the web view's storage) keeps that access across launches.
// Reads and writes go through a file coordinator, as Apple asks for shared
// folders, and files iCloud hasn't downloaded yet are asked for and picked
// up on a later look.
class FolderPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {

    let identifier = "FolderPlugin"
    let jsName = "BudgetierFolder"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listDirs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise)
    ]

    private var pickCall: CAPPluginCall?
    private let queue = DispatchQueue(label: "app.budgetier.folder")

    private var bookmarkFile: URL? {
        guard let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("budget-folder.bookmark")
    }

    /// The picked folder, with access started; nil when none or access is gone.
    private func openFolder() -> URL? {
        guard let file = bookmarkFile, let data = try? Data(contentsOf: file) else { return nil }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, bookmarkDataIsStale: &stale) else { return nil }
        guard url.startAccessingSecurityScopedResource() else { return nil }
        if stale, let fresh = try? url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil) {
            try? fresh.write(to: file, options: .atomic)
        }
        return url
    }

    private func describe(_ url: URL?) -> [String: Any] {
        guard let url = url else { return ["picked": false] }
        return ["picked": true, "id": url.path, "name": url.lastPathComponent, "canUse": FileManager.default.isWritableFile(atPath: url.path)]
    }

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.reject("The app isn't ready to show the folder picker.")
                return
            }
            self.pickCall = call
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [UTType.folder])
            picker.delegate = self
            picker.allowsMultipleSelection = false
            presenter.present(picker, animated: true)
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pickCall else { return }
        pickCall = nil
        guard let url = urls.first else {
            call.resolve(["picked": false, "cancelled": true])
            return
        }
        guard url.startAccessingSecurityScopedResource() else {
            call.reject("This folder can't be opened. Pick another one.")
            return
        }
        defer { url.stopAccessingSecurityScopedResource() }
        do {
            let data = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
            guard let file = bookmarkFile else { throw NSError(domain: "FolderPlugin", code: 1) }
            try data.write(to: file, options: .atomic)
            call.resolve(describe(url))
        } catch {
            call.reject("This folder can't be kept. Pick another one.")
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pickCall?.resolve(["picked": false, "cancelled": true])
        pickCall = nil
    }

    @objc func current(_ call: CAPPluginCall) {
        let url = openFolder()
        defer { url?.stopAccessingSecurityScopedResource() }
        if url == nil, let file = bookmarkFile, FileManager.default.fileExists(atPath: file.path) {
            call.resolve(["picked": true, "canUse": false, "name": "Folder"])
            return
        }
        call.resolve(describe(url))
    }

    @objc func forget(_ call: CAPPluginCall) {
        if let file = bookmarkFile { try? FileManager.default.removeItem(at: file) }
        call.resolve()
    }

    /// Runs `work` with the folder open, off the main thread.
    /// The app's own folder, which it uses without asking: Documents/Budgets.
    /// iOS doesn't clear it to free space, and it's in iCloud and computer
    /// backups of the iPhone.
    private func deviceFolder() throws -> URL {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            throw NSError(domain: "FolderPlugin", code: 3)
        }
        let dir = docs.appendingPathComponent("Budgets", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func withFolder(_ call: CAPPluginCall, _ work: @escaping (URL) throws -> Void) {
        queue.async {
            if call.getString("where") == "device" {
                do {
                    try work(try self.deviceFolder())
                } catch {
                    call.reject(error.localizedDescription, "folder-failed")
                }
                return
            }
            guard let root = self.openFolder() else {
                call.reject("Pick the folder again.", "no-access")
                return
            }
            defer { root.stopAccessingSecurityScopedResource() }
            do {
                try work(root)
            } catch {
                call.reject(error.localizedDescription, "folder-failed")
            }
        }
    }

    private func resolve(_ root: URL, _ path: String) throws -> URL {
        var url = root
        for part in path.split(separator: "/") where !part.isEmpty {
            if part == ".." || part == "." { throw NSError(domain: "FolderPlugin", code: 2) }
            url.appendPathComponent(String(part))
        }
        return url
    }

    private func coordinatedRead<T>(_ url: URL, _ body: (URL) throws -> T) throws -> T {
        var coordError: NSError?
        var result: Result<T, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordError) { readURL in
            result = Result { try body(readURL) }
        }
        if let coordError = coordError { throw coordError }
        return try result!.get()
    }

    private func entries(_ call: CAPPluginCall, dirs: Bool) {
        withFolder(call) { root in
            let dir = try self.resolve(root, call.getString("dir") ?? "")
            let fm = FileManager.default
            let keys: [URLResourceKey] = [.isDirectoryKey, .fileSizeKey]
            let items: [URL] = (try? self.coordinatedRead(dir) {
                try fm.contentsOfDirectory(at: $0, includingPropertiesForKeys: keys, options: [])
            }) ?? []
            var out: [Any] = []
            for item in items {
                let name = item.lastPathComponent
                if name.hasPrefix(".") {
                    // ".file.icloud": a file iCloud hasn't downloaded yet. Ask
                    // for it; it shows up on a later look.
                    if name.hasSuffix(".icloud") {
                        let real = item.deletingLastPathComponent().appendingPathComponent(String(name.dropFirst().dropLast(7)))
                        try? fm.startDownloadingUbiquitousItem(at: real)
                    }
                    continue
                }
                let values = try? item.resourceValues(forKeys: Set(keys))
                let isDir = values?.isDirectory ?? false
                if dirs && isDir {
                    out.append(name)
                } else if !dirs && !isDir {
                    out.append(["name": name, "size": values?.fileSize ?? 0])
                }
            }
            call.resolve(["entries": out])
        }
    }

    @objc func list(_ call: CAPPluginCall) { entries(call, dirs: false) }

    @objc func listDirs(_ call: CAPPluginCall) { entries(call, dirs: true) }

    @objc func read(_ call: CAPPluginCall) {
        withFolder(call) { root in
            let url = try self.resolve(root, call.getString("path") ?? "")
            guard FileManager.default.fileExists(atPath: url.path) else {
                try? FileManager.default.startDownloadingUbiquitousItem(at: url)
                call.resolve(["found": false])
                return
            }
            let data = try self.coordinatedRead(url) { try Data(contentsOf: $0) }
            call.resolve(["found": true, "data": data.base64EncodedString()])
        }
    }

    @objc func write(_ call: CAPPluginCall) {
        withFolder(call) { root in
            let url = try self.resolve(root, call.getString("path") ?? "")
            guard let data = Data(base64Encoded: call.getString("data") ?? "") else {
                call.reject("The file's contents are unreadable.", "write-failed")
                return
            }
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            var coordError: NSError?
            var writeError: Error?
            NSFileCoordinator().coordinate(writingItemAt: url, options: .forReplacing, error: &coordError) { writeURL in
                // .atomic writes a temporary file and swaps it in.
                do { try data.write(to: writeURL, options: .atomic) } catch { writeError = error }
            }
            if let error = coordError ?? writeError { throw error }
            call.resolve()
        }
    }
}
