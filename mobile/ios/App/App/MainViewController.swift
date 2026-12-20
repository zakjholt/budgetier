import Capacitor
import CryptoKit
import SafariServices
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
