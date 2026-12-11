import { router } from 'expo-router';
import { useEffect } from 'react';

// Android also delivers the sign-in redirect as a deep link. signInWithGoogle() handles the code itself, so go back to
// the login screen that is waiting for it: it moves on when signed in and shows the message when not.
export default function AuthRedirect() {
  useEffect(() => router.dismissTo('/login'), []);
  return null;
}
