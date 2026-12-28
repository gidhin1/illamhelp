import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="section stack" style={{ maxWidth: "38rem", margin: "12vh auto" }}>
      <h1>{staffTools.notFound}</h1>
      <p className="muted-text">{staffTools.checkAddress}</p>
      <div><Link className="button" href="/">{staffTools.dashboard}</Link></div>
    </main>
  );
}
