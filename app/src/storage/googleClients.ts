// Budgetier's Google sign-in for Google Drive: the OAuth client IDs from
// Budgetier's Google Cloud project. Client IDs aren't secret; Google ties
// each one to this app (the Android clients by package and signing key,
// which need no ID here). Empty until the project is set up, and Google
// Drive stays hidden in the app while the one for this platform is empty.
export const GOOGLE_CLIENTS: { web: string; ios: Record<string, string> } = {
  web: '',
  ios: {
    'app.budgetier': '',
    'app.budgetier.preview': '',
  },
};
