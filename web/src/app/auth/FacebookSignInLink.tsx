import { identity } from "@illamhelp/shared-types/messages/identity";
import Image from "next/image";
import styles from "./auth-flow.module.css";

export function FacebookSignInLink({ query = "" }: { query?: string }): JSX.Element {
  return (
    // OAuth starts with a top-level browser navigation.
    <a href={`/auth/oidc/facebook${query}`} className={styles.facebook}>
      <Image src="/auth/facebook-logo.png" alt="" width={20} height={20} />
      <span>{identity.facebook}</span>
    </a>
  );
}
