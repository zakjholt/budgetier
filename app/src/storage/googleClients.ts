// Budgetier's Google sign-in for Google Drive: the OAuth client IDs from
// Budgetier's Google Cloud project. Client IDs aren't secret; Google ties
// each one to this app (the Android clients by package and signing key,
// which need no ID here). Empty until the project is set up, and Google
// Drive stays hidden in the app while the one for this platform is empty.
export const GOOGLE_CLIENTS: { web: string; ios: Record<string, string> } = {
  web: '68641655764-9cebhbd3mjjg36o82visrv9031uoq4lp.apps.googleusercontent.com',
  ios: {
    'app.budgetier': '68641655764-jikeiofpjfqjl9uugsvg864lbjm6b8dq.apps.googleusercontent.com',
    // The preview uses the same client: Google's sign-in sheet checks the
    // client's own return address, not the app's bundle ID.
    'app.budgetier.preview': '68641655764-jikeiofpjfqjl9uugsvg864lbjm6b8dq.apps.googleusercontent.com',
  },
};
