import { Redirect } from 'expo-router';

// Android also delivers the sign-in redirect as a deep link; signInWithGoogle() handles the code itself.
export default function AuthRedirect() {
  return <Redirect href="/" />;
}
