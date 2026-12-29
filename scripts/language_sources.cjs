// Read application source as data. Do not import components or evaluate template expressions.
const fs = require("node:fs");
const ts = require(require.resolve("typescript", { paths: [__dirname + "/../web"] }));
const visible = /^(?:aria-(?:label|description|valuetext|roledescription)|accessibility(?:Label|Hint)|alt|title|subtitle|(?:aria|pick|picker|camera|upload|action|report)?label|placeholder|description|hint|helperText|message|text|caption|detail|summary|question|answer|heading|header|eyebrow|emptyText|error|body|buttonText|tooltip)$/i;

function purpose(node) {
  if (ts.isJsxText(node)) return "rendered";
  if (ts.isExpressionStatement(node.parent) || ts.isTypeNode(node.parent)) return null;
  let child = node;
  const file = node.getSourceFile().fileName;
  for (let p = node.parent; p; child = p, p = p.parent) {
    // The left side is an exact protocol match, never a translation target.
    if (ts.isArrayLiteralExpression(p) && ts.isArrayLiteralExpression(p.parent)
        && file.endsWith("/ui-errors.ts")) {
      return p.elements[0] === child ? "protocol" : "feedback";
    }
    if (ts.isVariableDeclaration(p) && file.endsWith("/ui-errors.ts") && p.name.getText() === "fallback") return "protocol";
    if (ts.isJsxExpression(p) && !ts.isJsxAttribute(p.parent)) return "rendered";
    if (ts.isJsxAttribute(p) || ts.isPropertyAssignment(p)) {
      if (p.name === child) return null;
      const key = p.name.getText().replace(/["']/g, "");
      if (key === "scope" && file.endsWith("/server/member-auth.ts")) return "protocol";
      if (visible.test(key)) return key;
      if (ts.isJsxAttribute(p) || /^(?:href|route|id|icon|style|color|fontFamily|testID|className|key|type|code|role)$/.test(key)) return null;
      break;
    }
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      const call = p.expression.getText().split(".").pop();
      // Job cards render the translated helper result. The literal inputs
      // select audience and booking role. A literal JSX label stays reviewable.
      if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && ts.isStringLiteral(node)) {
        const nativeJobs = ("/" + file).endsWith("/mobile/src/screens/JobsScreen.tsx");
        const webJobs = ("/" + file).endsWith("/web/src/app/(mui)/jobs/JobsWorkspace.tsx");
        const webDetail = ("/" + file).endsWith("/web/src/app/(mui)/jobs/[id]/page.tsx");
        if ((nativeJobs || webDetail) && call === "bookingConflict" && p.arguments[0] === node &&
            node.text === "assign") return "protocol";
        if ((nativeJobs || webJobs) && call === "jobVisibilityLabel" && p.arguments[0] === node &&
            ["public", "connections_only"].includes(node.text)) return "protocol";
        if (nativeJobs && call === "renderBooking" && p.arguments[1] === node &&
            ["owner", "provider"].includes(node.text)) return "protocol";
      }
      // Internal assertions use the packaged staff errors at the UI boundary.
      // Exclude only these exact, thrown literals, never new errors or visible labels.
      if (ts.isNewExpression(p) && p.expression.getText() === "Error" && ts.isThrowStatement(p.parent) &&
          ts.isStringLiteral(node) && p.arguments?.[0] === node) {
        if (("/" + file).endsWith("/admin/src/lib/api.ts") &&
            ["Missing media receipt", "Invalid verification queue", "Missing verification receipt",
             "Invalid review access", "Invalid assignment queue", "Invalid assignment",
             "Missing assignment receipt", "Missing review assignment", "Invalid safety queue",
             "Invalid safety case", "Invalid responder", "Unconfirmed assignment", "Invalid safety details",
             "Invalid safety decision", "Unconfirmed decision"].includes(node.text)) return "protocol";
        if (("/" + file).endsWith("/admin/src/components/ui/useStaffQueue.ts") &&
            node.text === "Missing staff session") return "protocol";
        if (("/" + file).endsWith("/admin/src/components/session/SessionProvider.tsx") &&
            node.text === "useSession must be used within SessionProvider") return "protocol";
      }
      // Only the callback route's response and retry page reach the browser.
      if (file.endsWith("/server/member-auth.ts") && (call === "Error" || call === "super")) return "protocol";
      if (/^(?:Error|.*Error|alert|confirm|setHint|setNotice|setMessage|setFeedback|Response)$/.test(call)) return "feedback";
      if (/^(?:fetch|replace|join|split|log|warn|error|addEventListener|test|match|includes|startsWith|endsWith|querySelectorAll)$/.test(call)) return null;
    }
    if (ts.isBinaryExpression(p) && ["===", "!==", "==", "!="].includes(p.operatorToken.getText())) return null;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p)
        || ts.isElementAccessExpression(p) || ts.isCaseClause(p)) return null;
    if (ts.isStatement(p)) break;
  }
  return "candidate";
}

function scan(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  if (tree.parseDiagnostics.length) throw new Error("Cannot parse " + file);
  function visit(n) {
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateExpression(n)) {
      const kind = purpose(n);
      const text = ts.isTemplateExpression(n)
        ? n.head.text + n.templateSpans.map((s, i) => "{" + i + "}" + s.literal.text).join("")
        : n.text;
      if (kind && /\p{L}/u.test(text)
          && (kind !== "candidate" || candidate(text))) {
        const line = tree.getLineAndCharacterOfPosition(n.getStart(tree)).line + 1;
        const role = /^[A-Z]+(?:_[A-Z]+)+$/.test(text) ? "protocol" : kind;
        process.stdout.write(JSON.stringify([file, line, role, text]) + "\n");
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(tree);
}
// Include helper tables and dynamically selected captions. Skip embedded programs and styles.
function candidate(text) {
  if (/max-age=|^Unexpected mobile render failure$/.test(text)) return false;
  if (/redis\.call\(|^\s*\(\(\) =>|^<!doctype|\b(?:solid|rgba|linear-gradient)\b|^\d+(?:px|vh|rem)|^(?:Authorization|Bearer\b|Content-Type|Accept$)|^a\[href\]/i.test(text)) return false;
  return /(?:^\p{Lu}\p{Ll}+(?:[.!?…]|\.\.\.)?$|[\p{L}.,!?]\s+[\p{L}{(]|^\{\d+\}\s+\p{L}|^\p{Lu}\p{Ll}+\s+\d+%$|^IllamHelp$)/u.test(text);
}

for (const file of process.argv.slice(2)) scan(file, fs.readFileSync(file, "utf8"));
