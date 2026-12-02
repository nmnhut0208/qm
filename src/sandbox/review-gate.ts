import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { DeployFile } from "../deploy/deploy-service.ts";
import type { ExecResult, Sandbox, SandboxHandle } from "./sandbox.ts";

const GATE = readFileSync(new URL("./review-gate.sh", import.meta.url));
const HOOKS = [
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "pre-receive",
  "update",
  "proc-receive",
  "post-receive",
  "post-update",
  "reference-transaction",
  "push-to-checkout",
  "pre-auto-gc",
  "post-rewrite",
  "sendemail-validate",
  "p4-changelist",
  "p4-prepare-changelist",
  "p4-post-changelist",
  "p4-pre-submit",
  "post-index-change",
];

const INSTALL = [
  `d="$HOME/.secure-coder"`,
  `mkdir -p "$d/hooks" && printf '%s' ${GATE.toString("base64")} | base64 -d >"$d/gate.next" || exit 1`,
  `chmod 555 "$d/gate.next" && mv -f "$d/gate.next" "$d/gate" || exit 1`,
  `for h in ${HOOKS.join(" ")}; do ln -sf ../gate "$d/hooks/$h" || exit 1; done`,
  `[ "$(git config --type=path --get core.hooksPath)" = "$d/hooks" ] || { echo "git does not take its hooks path from the environment" >&2; exit 1; }`,
].join("\n");

export const REVIEW_GATE_ENV = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "core.hooksPath",
  GIT_CONFIG_VALUE_0: "~/.secure-coder/hooks",
};

const failure = (result: ExecResult): string =>
  result.stderr.trim() || result.stdout.trim() || (result.timedOut ? "timed out" : `exit ${result.code}`);

export async function installReviewGate(sandbox: Sandbox, handle: SandboxHandle): Promise<void> {
  const result = await sandbox.run(handle, INSTALL);
  if (result.code !== 0) throw new Error(`review gate install failed: ${failure(result)}`);
}

function contentId(files: readonly DeployFile[]): string {
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    hash.update(`${file.path}\0`);
    hash.update(createHash("sha256").update(file.data).digest());
  }
  return hash.digest("hex");
}

export async function assertContentReviewed(
  sandbox: Sandbox,
  handle: SandboxHandle,
  files: readonly DeployFile[],
): Promise<void> {
  const id = contentId(files);
  const result = await sandbox.run(handle, `"$HOME/.secure-coder/gate" check ${id}`);
  if (result.code === 1)
    throw new Error(
      `secure-coder: this app content has no recorded review. Read the secure-coder skill and run its review; once it is clean, record content ${id} and publish again.`,
    );
  if (result.code !== 0) throw new Error(`review gate check failed: ${failure(result)}`);
}
