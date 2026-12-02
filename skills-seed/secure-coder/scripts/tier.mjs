#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const list = (...groups) => groups.flatMap((group) => group.split(" "));

const FLOOR = [
  {
    why: "guardrail, code-owner or agent instruction file",
    dirs: list(".secure-coder .claude .codex .cursor .agents skills skills-seed prompts"),
    names: list(
      "codeowners owners owners_aliases maintainers agents.md claude.md gemini.md skill.md copilot-instructions.md",
      ".cursorrules .windsurfrules .clinerules",
    ),
  },
  {
    why: "CI or git hook configuration",
    dirs: list(
      ".github .gitlab .gitea .forgejo .circleci .buildkite .teamcity .tekton .semaphore .woodpecker",
      ".husky .githooks ci .ci",
    ),
    starts: list(
      ".gitlab-ci jenkinsfile azure-pipelines bitbucket-pipelines .travis .drone .woodpecker .cirrus cloudbuild",
      "buildspec appveyor .appveyor .pre-commit-config lefthook .lefthook",
    ),
  },
  {
    why: "dependency manifest or lockfile",
    dirs: list("vendor node_modules third_party"),
    names: list(
      "package.json package-lock.json npm-shrinkwrap.json pnpm-lock.yaml pnpm-workspace.yaml bower.json",
      "deno.json deno.jsonc .npmrc .yarnrc .yarnrc.yml gemfile gems.rb pyproject.toml pipfile setup.py setup.cfg",
      "environment.yml go.mod go.sum go.work go.work.sum cargo.toml pom.xml build.gradle build.gradle.kts",
      "settings.gradle settings.gradle.kts libs.versions.toml gradle-wrapper.properties build.sbt plugins.sbt",
      "deps.edn project.clj composer.json mix.exs rebar.config pubspec.yaml package.swift package.resolved",
      "podfile cartfile cartfile.resolved packages.config packages.lock.json directory.packages.props",
      "nuget.config paket.dependencies global.json stack.yaml cabal.project flake.nix conanfile.txt conanfile.py",
      "vcpkg.json renovate.json .gitmodules .tool-versions .nvmrc .node-version .python-version .ruby-version",
    ),
    starts: list("requirements- requirements_"),
    ends: list(
      ".lock .lockb .lockfile .gemspec .csproj .fsproj .vbproj .cabal .podspec",
      "requirements.txt requirements.in constraints.txt",
    ),
  },
  {
    why: "secret or environment file",
    starts: list(".env .netrc .htpasswd id_rsa id_dsa id_ecdsa id_ed25519"),
    ends: list(".pem .key .p12 .pfx .jks .keystore .enc .gpg .tfvars"),
  },
  {
    why: "database migration or schema",
    codeOnly: true,
    dirs: list("migrations migration migrate alembic flyway liquibase prisma drizzle db database schema schemas"),
    ends: list(".sql .prisma .ddl .dbml"),
    stems: list("migration schema"),
  },
  {
    why: "authentication, session, permission or access-control code",
    codeOnly: true,
    stems: list(
      "authent authoriz authoris oauth openid login logout signin signup signout session password passwd passkey",
      "webauthn credential permission privilege impersonat tenant tenancy csrf xsrf",
    ),
    words: list(
      "auth authn authz sso saml oidc jwt jwks mfa otp totp 2fa acl acls rbac abac role roles access guard guards",
      "policy policies ability abilities security cors sudo token tokens",
    ),
    pairs: ["sign in", "sign up", "sign out", "log in", "log out"],
  },
  {
    why: "secret or environment configuration",
    codeOnly: true,
    stems: list("secret environment certificate"),
    words: list("env envs key keys apikey apikeys vault kms cert certs"),
  },
];
const DOC_ENDS = list(".md .markdown .rst .adoc");
const DOC_NAMES = list("readme changelog license licence contributing authors notice copying");
const STYLE_ENDS = list(".css .scss .sass .less .styl");
const TEST_DIRS = list("test tests __tests__");
const TEST_MARKS = list(".test. .spec. _test. _spec.");
const LINK_MODES = list("120000 160000");

const isLower = (character) => character >= "a" && character <= "z";
const isUpper = (character) => character >= "A" && character <= "Z";
const isDigit = (character) => character >= "0" && character <= "9";

function words(path) {
  const found = [];
  let word = "";
  for (let at = 0; at < path.length; at++) {
    const character = path[at];
    const previous = path[at - 1] ?? "";
    const letter = isLower(character) || isUpper(character) || isDigit(character);
    const startsWord =
      isUpper(character) &&
      (isLower(previous) || isDigit(previous) || (isUpper(previous) && isLower(path[at + 1] ?? "")));
    if ((!letter || startsWord) && word) {
      found.push(word.toLowerCase());
      word = "";
    }
    if (letter) word += character;
  }
  return word ? [...found, word.toLowerCase()] : found;
}

function describe(path) {
  const dirs = path.toLowerCase().split("/");
  const name = dirs.pop();
  const stem = name.split(".")[0];
  const prose =
    [...DOC_ENDS, ...STYLE_ENDS].some((end) => name.endsWith(end)) ||
    (DOC_NAMES.includes(stem) && (name === stem || name === `${stem}.txt`));
  const test =
    dirs.some((dir) => TEST_DIRS.includes(dir)) ||
    TEST_MARKS.some((mark) => name.includes(mark)) ||
    name.startsWith("test_");
  return { dirs, name, prose, test, words: words(path) };
}

function onFloor(group, file) {
  if (group.codeOnly && file.prose) return false;
  return (
    file.dirs.some((dir) => group.dirs?.includes(dir)) ||
    group.names?.includes(file.name) ||
    group.starts?.some((start) => file.name.startsWith(start)) ||
    group.ends?.some((end) => file.name.endsWith(end)) ||
    file.words.some(
      (word, at) =>
        group.words?.includes(word) ||
        group.stems?.some((stem) => word.startsWith(stem)) ||
        group.pairs?.includes(`${word} ${file.words[at + 1]}`),
    )
  );
}

function holdPrefix(hold) {
  let prefix = hold.trim().toLowerCase();
  while (prefix.startsWith("./") || prefix.startsWith("/")) prefix = prefix.slice(prefix.startsWith("/") ? 1 : 2);
  return prefix === "." ? "" : prefix;
}

export function classify(path, holds = []) {
  const file = describe(path);
  const floor = FLOOR.find((group) => onFloor(group, file));
  if (floor) return { class: "floor", reason: floor.why };
  const hold = holds.map(holdPrefix).find((prefix) => path.toLowerCase().startsWith(prefix));
  if (hold !== undefined) return { class: "hold", reason: `under the hold on ${hold || "the whole repository"}` };
  if (file.prose) return { class: "safe", reason: "documentation or stylesheet" };
  if (file.test) return { class: "safe", reason: "test" };
  return { class: "other", reason: "needs a reviewer's decision" };
}

function kindOf(change, path, holds) {
  if (change.link) return { class: "floor", reason: "symbolic link or submodule" };
  const found = classify(path, holds);
  return found.class === "safe" && change.binary ? { class: "other", reason: "binary file" } : found;
}

export function tier(changes, holds = []) {
  const rows = changes.flatMap((change) =>
    (change.from ? [change.from, change.path] : [change.path]).map((path) => {
      const moved = path === change.from;
      const kind = kindOf(change, path, holds);
      return {
        file: { path, class: kind.class, added: moved ? 0 : change.added, removed: moved ? 0 : change.removed },
        reason: `${path}${moved ? ` (renamed to ${change.path})` : ""}: ${kind.reason}`,
      };
    }),
  );
  const files = rows.map((row) => row.file);
  const reasonsFor = (...classes) => rows.filter((row) => classes.includes(row.file.class)).map((row) => row.reason);
  const held = reasonsFor("floor", "hold");
  const undecided = reasonsFor("other");
  if (held.length > 0) return { label: "needs-human", reasons: held, files };
  if (undecided.length > 0) return { label: "review", reasons: undecided, files };
  if (files.length === 0) return { label: "review", reasons: ["no changed files between the base and HEAD"], files };
  return { label: "low-risk", reasons: ["every changed file is documentation, a stylesheet or a test"], files };
}

function changedFiles(repo, base) {
  const range = `${base}...HEAD`;
  const options = ["--raw", "--numstat", "-z", "--find-renames", "--no-ext-diff", "--no-textconv"];
  const output = execFileSync("git", ["-C", repo, "diff", ...options, range], {
    encoding: "utf8",
    maxBuffer: Infinity,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const fields = output.split("\0");
  const links = new Set();
  const changes = [];
  for (let at = 0; at < fields.length; at++) {
    if (fields[at].startsWith(":")) {
      const [oldMode, newMode, , , status] = fields[at].slice(1).split(" ");
      const paths = "RC".includes(status[0]) ? [fields[++at], fields[++at]] : [fields[++at]];
      if ([oldMode, newMode].some((mode) => LINK_MODES.includes(mode))) paths.forEach((path) => links.add(path));
      continue;
    }
    const [added, removed, ...rest] = fields[at].split("\t");
    if (removed === undefined) continue;
    const counts = { added: Number(added) || 0, removed: Number(removed) || 0, binary: added === "-" };
    const path = rest.join("\t");
    if (path) changes.push({ path, ...counts });
    else changes.push({ from: fields[++at], path: fields[++at], ...counts });
  }
  return changes.map((change) => ({ ...change, link: links.has(change.path) || links.has(change.from) }));
}

function main() {
  const { values } = parseArgs({
    options: { repo: { type: "string" }, base: { type: "string" }, hold: { type: "string", multiple: true } },
  });
  if (!values.repo || !values.base || values.base.startsWith("-"))
    throw new Error("usage: tier.mjs --repo <checkout> --base <ref> [--hold <path prefix>]...");
  console.log(JSON.stringify(tier(changedFiles(values.repo, values.base), values.hold ?? []), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
