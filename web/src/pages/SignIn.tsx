const MESSAGES: Record<string, string> = {
  not_allowed: 'That Google account isn’t on this budget’s guest list. Ask whoever set it up to add it to ALLOWED_EMAILS.',
  expired: 'The sign-in took too long. Please try again.',
  no_identity: 'Google didn’t share a verified email address. Please try again.',
  access_denied: 'Sign-in was cancelled.',
};

export function SignIn() {
  const error = new URLSearchParams(location.search).get('error');
  return (
    <main className="main" style={{ justifyContent: 'center', minHeight: '100dvh', maxWidth: 420, paddingBottom: 24 }}>
      <img src="/jar.svg" alt="" width={56} height={56} />
      <h1>
        Our household <em>jars</em>
      </h1>
      <p className="eyebrow" style={{ fontSize: 15, lineHeight: 1.5 }}>
        Sign in with the Google account you use for the budget. The app only sees your name and email address.
      </p>
      {error && (
        <p className="error" role="alert">
          {MESSAGES[error] ?? 'Something went wrong signing in. Please try again.'}
        </p>
      )}
      <a className="btn primary" href="/api/auth/google/start" style={{ alignSelf: 'stretch' }}>
        Sign in with Google
      </a>
    </main>
  );
}
