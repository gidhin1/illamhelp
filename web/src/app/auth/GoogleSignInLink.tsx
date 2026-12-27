import { identity } from "@illamhelp/shared-types/messages/identity";
import Image from "next/image";
import styles from "./auth-flow.module.css";

export function GoogleSignInLink({ query = "" }: { query?: string }): JSX.Element {
  return (
    // OAuth starts with a top-level browser navigation.
    <a href={`/auth/oidc/google${query}`} className={styles.google} aria-label={identity.google}>
      <Image src="/auth/google-sign-in-light.png" className={styles.googleLight} alt="" width={180} height={40} unoptimized />
      <Image src="/auth/google-sign-in-dark.png" className={styles.googleDark} alt="" width={180} height={40} unoptimized />
    </a>
  );
}
