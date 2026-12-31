// The update feed: keys, signed statements and the check that nothing incomplete is offered to anybody.
//
// What Walia expects is written down in docs/WINDOWS-UPDATES.md and read by src-tauri/src/updates/feed.rs. The
// tree this tool keeps is the tree a server hands out, file by file:
//   feed/<channel>-<platform>.json          which version is current on a channel, for at most seven days
//   v<version>/release-<platform>.json      what that version is, signed once, by hand
//   v<version>/<package>                    Setup, the MSI, the portable ZIP; the app of a Mac as a ZIP; the DEB for Ubuntu
//
//   node scripts/update-feed.cjs keys [<new folder>] [--second <another place>]
//   node scripts/update-feed.cjs key <release|freshness> <new key file>
//   node scripts/update-feed.cjs job-key <owner/name> --key <freshness key file> [--next] [--gh <program>]
//   node scripts/update-feed.cjs release <tree> <folder of a packed release> --key <file> [--channels beta]
//   node scripts/update-feed.cjs point <tree> <channel> <version> --key <file> [--days 7]
//   node scripts/update-feed.cjs offer <tree> <version> <channels> --key <file> [--back]
//   node scripts/update-feed.cjs refresh <tree> --key <file> [--even-expired]
//   node scripts/update-feed.cjs check <tree or https address> [--like <tree>]
//   node scripts/update-feed.cjs fetch <https address> <new tree> [--with <version>] [--known <tree>] [--even-expired]
//   node scripts/update-feed.cjs unchanged <https address> <tree made by fetch>
//   node scripts/update-feed.cjs leads-to <https address> <owner/name>
//   node scripts/update-feed.cjs built-with <the part "updates" of Walia.exe --build-info, as Base64>
//
// keys       makes everything that is needed once: the pair in use, a second copy of it, a reserve pair, and their
//            public halves in src-tauri/update-source.json. It asks for one passphrase and sends nothing anywhere.
// job-key    gives the daily job of the release repository its freshness key, under a passphrase that is made up here
//            and shown to nobody. The owner's own passphrase never leaves this PC. --next adds the second key beside
//            the present one, while a key is being changed.
// offer      points some channels to a version, says anew what the others offer, and checks everything.
// fetch      takes what the server hands out at this moment, so that the next step begins with what is public and
//            not with what a folder on one PC believes. unchanged asks right before the upload whether it still is.
//
// leads-to   asks whether an address of our own (https://updates.walia.run/) sends Walia to the files of that repository.
//
// --platform macos-universal is for release, point, offer, refresh, check, fetch and unchanged of the Mac, and
// --platform linux-x86_64 for those of Ubuntu. Without it they are about Windows (windows-x86_64). Each platform has
// its own statements, versions and packages, and nothing that is done for one of them reads or writes a file of another.
//
// --key can be given more than once: every statement is then signed with each of the keys (docs/WINDOWS-UPDATES.md,
// "Changing a key"). A key file is encrypted with a passphrase that is asked for. A job without a person has the
// key and its passphrase in WALIA_UPDATE_KEY and WALIA_UPDATE_PASSPHRASE, and a second pair in WALIA_UPDATE_NEXT_KEY
// and WALIA_UPDATE_NEXT_PASSPHRASE. A key never belongs into this repository, and this tool refuses to write it there.
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const RELEASE = "Walia update release v1\n";
const FRESHNESS = "Walia update freshness v1\n";
const DAY = 24 * 60 * 60 * 1000;
const MOST_DAYS = 7;
/** What feed.rs reads. */
const MOST_NOTES = 64 * 1024, MOST_FEED = 256 * 1024;
const CHANNELS = ["stable", "beta"];
const ROOT = path.resolve(__dirname, "..");
const SOURCE = path.join(ROOT, "src-tauri", "update-source.json");
/** What a finished release has for Windows: kind, name in the packed folder, name for the feed, first bytes. */
const WINDOWS = [
  ["setup", "Walia Setup.exe", v => `Walia-${v}-x64-setup.exe`, "4d5a"],
  ["msi", "Walia Setup (MSI).msi", v => `Walia-${v}-x64.msi`, "d0cf11e0a1b11ae1"],
  ["portable", "Walia Portable.zip", v => `Walia-${v}-x64-portable.zip`, "504b0304"],
];

/** The Mac has one package, the app for every Mac, as scripts/package-mac.sh packs it. */
const MAC = "macos-universal";
const macName = v => `Walia-${v}-macOS-universal.zip`;
/** Ubuntu has one package, as scripts/build-linux.sh makes it. */
const LINUX = "linux-x86_64";
const debName = v => `Walia_${v}_amd64.deb`;
function products(platform, version) {
  if (platform === "windows-x86_64") return WINDOWS;
  if (platform === MAC) return [["app", macName(version), macName, "504b0304"]];
  if (platform === LINUX) return [["deb", debName(version), debName, "213c617263683e0a"]];
  refuse("There are no updates for that platform.");
}

// Only the release machine inspects control fields. The daily refresh
// verifies the signed bytes and needs no native package tools.
function debSize(file, version) {
  const field = name => {
    const result = spawnSync("dpkg-deb", ["--field", path.resolve(file), name], { encoding: "utf8" });
    if (result.status !== 0) refuse("Cannot read the Ubuntu package metadata.");
    return result.stdout.trim();
  };
  const size = Number(field("Installed-Size")) * 1024;
  if (field("Package") !== "walia" || field("Architecture") !== "amd64" || field("Version") !== version ||
      !Number.isSafeInteger(size) || size <= 0 || size > 4 * 1024 ** 3) refuse("Wrong Ubuntu package, architecture, version or installed size.");
  return size;
}

class Refused extends Error {}
const refuse = (text) => { throw new Refused(text); };
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const isVersion = (v) => typeof v === "string" && /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
const compare = (a, b) => { const [x, y] = [a, b].map(v => v.split(".").map(Number)); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

function fileSha(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(1 << 20);
    for (let n; (n = fs.readSync(fd, buffer)) > 0;) hash.update(buffer.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return hash.digest("hex");
}

// ---------------------------------------------------------------- keys

const point = (key) => { const { x, y } = key.export({ format: "jwk" }); return Buffer.concat([Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]); };
const keyId = (xy) => sha(xy).slice(0, 16);
const publicKey = (hex) => crypto.createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: Buffer.from(hex.slice(0, 64), "hex").toString("base64url"), y: Buffer.from(hex.slice(64), "hex").toString("base64url") } });
const stretch = (passphrase, salt) => crypto.scryptSync(passphrase, salt, 32, { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });

/** A new key as the text of its file. `passphrase` null makes one for rehearsals: not encrypted, and never accepted for a source that is not a rehearsal. */
function createKey(role, passphrase) {
  if (!["release", "freshness"].includes(role)) refuse("A key is for the role release or freshness.");
  if (passphrase !== null && passphrase.length < 14) refuse("The passphrase needs at least 14 characters.");
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const xy = point(privateKey);
  const secret = privateKey.export({ format: "der", type: "pkcs8" });
  if (passphrase === null) return JSON.stringify({ walia: "update-key/1", role, id: keyId(xy), public: xy.toString("hex"), rehearsal: true, secret: secret.toString("base64") }, null, 2);
  return sealed(role, xy.toString("hex"), secret, passphrase);
}

/** The text of a key file: the secret half only encrypted, bound to its role and its public half. */
function sealed(role, xy, secret, passphrase) {
  const file = { walia: "update-key/1", role, id: keyId(Buffer.from(xy, "hex")), public: xy };
  const salt = crypto.randomBytes(16), nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", stretch(passphrase, salt), nonce);
  cipher.setAAD(Buffer.from(role + file.public));
  const closed = Buffer.concat([cipher.update(secret), cipher.final()]);
  return JSON.stringify({ ...file, salt: salt.toString("base64"), nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64"), sealed: closed.toString("base64") }, null, 2);
}

function openKey(text, role, passphrase) {
  let f;
  try { f = JSON.parse(text); } catch { refuse("That is not a key file of this tool."); }
  if (f.walia !== "update-key/1") refuse("That is not a key file of this tool.");
  if (f.role !== role) refuse(`This is the ${f.role} key. The ${role} key is needed here.`);
  let secret;
  if (f.rehearsal) secret = Buffer.from(f.secret, "base64");
  else {
    try {
      const open = crypto.createDecipheriv("aes-256-gcm", stretch(passphrase ?? "", Buffer.from(f.salt, "base64")), Buffer.from(f.nonce, "base64"));
      open.setAAD(Buffer.from(f.role + f.public));
      open.setAuthTag(Buffer.from(f.tag, "base64"));
      secret = Buffer.concat([open.update(Buffer.from(f.sealed, "base64")), open.final()]);
    } catch { refuse("The passphrase is wrong, or the key file was changed."); }
  }
  const key = crypto.createPrivateKey({ key: secret, format: "der", type: "pkcs8" });
  const xy = point(key).toString("hex");
  if (xy !== f.public) refuse("The key file contradicts itself.");
  return { key, id: keyId(Buffer.from(xy, "hex")), public: xy, rehearsal: !!f.rehearsal };
}

const RESERVE = "Reserve - keep offline";
const inside = (file, folder) => { const way = path.relative(folder, file); return !way.startsWith("..") && !path.isAbsolute(way); };
const samePlace = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** All keys of the owner at once: the pair in use, and a reserve pair that is only ever needed after a loss or a theft.
 * The pair in use is written to `folder` and `second`. The reserve goes to `second` alone, or without one into a folder
 * of its own that can be moved away. Every file is read back and opened before anybody is told that it is there. */
function createKeys(folder, second, passphrase) {
  const places = [folder, second].filter(Boolean).map(p => path.resolve(p));
  if (places.length > 1 && (samePlace(...places) || inside(places[0], places[1]) || inside(places[1], places[0]))) refuse("The second copy needs a place of its own, such as a USB stick.");
  for (const place of places) if (inside(place, ROOT)) refuse("Keep the keys outside this repository.");
  const made = {}, files = [];
  for (const which of ["use", "reserve"]) for (const role of ["release", "freshness"]) {
    const text = createKey(role, passphrase), name = `walia-${which === "use" ? "" : "reserve-"}${role}.key`;
    (made[`${role}Keys`] ??= []).push(JSON.parse(text).public);
    const where = which === "use" ? places : [places[1] ? path.join(places[1], RESERVE) : path.join(places[0], RESERVE)];
    for (const place of where) files.push({ role, text, file: path.join(place, name) });
  }
  const there = files.find(f => fs.existsSync(f.file));
  if (there) refuse(`${there.file} is there already. A key is never written over.`);
  const written = [];
  try {
    for (const f of files) {
      fs.mkdirSync(path.dirname(f.file), { recursive: true });
      fs.writeFileSync(f.file, f.text, { flag: "wx", mode: 0o600 });
      written.push(f.file);
      if (openKey(fs.readFileSync(f.file, "utf8"), f.role, passphrase).public !== JSON.parse(f.text).public) refuse(`${f.file} could not be read back.`);
    }
  } catch (e) {
    // Half a set of keys would be taken for a whole one later.
    for (const file of written) fs.rmSync(file, { force: true });
    throw e;
  }
  return { ...made, files: files.map(f => f.file) };
}

/** The public halves into the update source of a checkout. Keys that are there already are never replaced by this. */
function trustKeys(file, { releaseKeys, freshnessKeys }) {
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  if (s.releaseKeys.length || s.freshnessKeys.length) refuse(`${path.basename(file)} names keys already. Installed copies of Walia trust them. docs/WINDOWS-UPDATES.md says how a key is changed.`);
  writeWhole(file, JSON.stringify({ ...s, releaseKeys, freshnessKeys }, null, 2) + "\n");
}

/** The same key under a passphrase of its own, for the job that renews the feed. The owner's passphrase stays with the owner. */
function sealAgain(text, role, passphrase, next) {
  const { key, public: xy, rehearsal } = openKey(text, role, passphrase);
  if (rehearsal) refuse("This key was made for a rehearsal.");
  return sealed(role, xy, key.export({ format: "der", type: "pkcs8" }), next);
}

/** gh with `input`. The program is named by whoever starts this, so that what PowerShell finds and what runs here are the
 * same. A .cmd needs a shell; every argument is one of ours and holds only letters, digits and - _ . / */
function runGh(program, args, input) {
  const set = { input, encoding: "utf8", windowsHide: true };
  return /\.(cmd|bat)$/i.test(program) ? spawnSync(`"${program}" ${args.join(" ")}`, { ...set, shell: true }) : spawnSync(program, args, set);
}

/** Hands the job its key as two secrets of the environment "feed". They go to gh through its input: a command line can be
 * read by every program of this PC. */
function giveJobKey(repository, text, passphrase, run, next = false) {
  const own = crypto.randomBytes(32).toString("base64url");
  const name = next ? "WALIA_NEXT_FRESHNESS" : "WALIA_FRESHNESS", key = sealAgain(text, "freshness", passphrase, own);
  openKey(key, "freshness", own);
  const secrets = { [`${name}_KEY`]: key, [`${name}_PASSPHRASE`]: own };
  for (const [name, value] of Object.entries(secrets)) {
    const r = run(["secret", "set", name, "--env", "feed", "--repo", repository], value);
    if (r.status !== 0) refuse(`GitHub did not take ${name}: ${`${r.stderr ?? ""}`.trim() || r.error?.message}`);
  }
}

/** One signature for each key. While a key is being changed, older copies of Walia know only one of the two. */
const sign = (keys, domain, text) => [keys].flat().map(key => ({ key: key.id, signature: crypto.sign("sha256", Buffer.from(domain + text), { key: key.key, dsaEncoding: "ieee-p1363" }).toString("hex") }));

function readSource(file = SOURCE) {
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!s.releaseKeys.length || !s.freshnessKeys.length) refuse(`${path.basename(file)} has no keys yet. Create them and put their public halves there (docs/WINDOWS-UPDATES.md).`);
  return s;
}

/** The key has to be one that Walia trusts for that role, or its signature would help nobody. */
function trusted(source, role, keys) {
  for (const key of [keys].flat()) {
    if (!source[`${role}Keys`].includes(key.public)) refuse(`Walia does not trust this ${role} key: it is not in the update source of this build.`);
    if (key.rehearsal && !source.rehearsal) refuse("This key was made for a rehearsal. Nothing real is signed with it.");
  }
}

// ---------------------------------------------------------------- statements

/** The part of docs/WHATS-NEW.md about one version. */
function notesFor(text, version) {
  const parts = text.replace(/\r/g, "").split(/^## /m).slice(1);
  const part = parts.find(p => p.slice(0, p.indexOf("\n")).trim() === version);
  const notes = part ? part.slice(part.indexOf("\n") + 1).trim() : "";
  if (!notes) refuse(`docs/WHATS-NEW.md says nothing about ${version}.`);
  return notes;
}

/** What the files of a ZIP take once they are out of it. */
function unpackedSize(file) {
  const data = fs.readFileSync(file);
  const end = data.lastIndexOf(Buffer.from("504b0506", "hex"));
  if (end < 0) refuse(`${path.basename(file)} is not a ZIP.`);
  let at = data.readUInt32LE(end + 16), sum = 0;
  for (let n = data.readUInt16LE(end + 10); n > 0; n--) {
    sum += data.readUInt32LE(at + 24);
    at += 46 + data.readUInt16LE(at + 28) + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return sum;
}

function releaseText({ version, platform = "windows-x86_64", channels, notes, schema, minVersion, minSystem, packages, now }) {
  if (!isVersion(version) || !isVersion(minVersion)) refuse("A version is three numbers, such as 0.5.1.");
  if (compare(minVersion, version) > 0) refuse(`${minVersion} is later than ${version}.`);
  if (!channels.length || channels.some(c => !CHANNELS.includes(c))) refuse(`Channels are ${CHANNELS.join(" and ")}.`);
  if (!Number.isInteger(schema) || schema < 1) refuse("The schema of the workspace is missing.");
  if (Buffer.byteLength(notes) > MOST_NOTES) refuse(`The part about ${version} in docs/WHATS-NEW.md is too long. Walia reads ${MOST_NOTES / 1024} KB at most.`);
  return JSON.stringify({ format: 1, product: "Walia", platform, channels, version, releasedAt: now, minVersion, minSystem, schema, notes, packages });
}

function freshnessText({ release, channel, days, now }) {
  const r = JSON.parse(release);
  if (!(days > 0 && days <= MOST_DAYS)) refuse(`A statement holds for at most ${MOST_DAYS} days.`);
  if (!r.channels.includes(channel)) refuse(`Walia ${r.version} was not released for ${channel}.`);
  // Ten minutes back, so that a PC whose clock is a little behind does not take it for a statement from the future.
  const issuedAt = now - 10 * 60 * 1000;
  return JSON.stringify({ format: 1, product: "Walia", platform: r.platform, channel, version: r.version, release: sha(release), issuedAt, expiresAt: issuedAt + Math.round(days * DAY) });
}

function verified(keys, domain, text, signatures) {
  return Array.isArray(signatures) && signatures.some(s => keys.some(k => keyId(Buffer.from(k, "hex")) === s.key && /^[0-9a-f]{128}$/.test(s.signature) &&
    crypto.verify("sha256", Buffer.from(domain + text), { key: publicKey(k), dsaEncoding: "ieee-p1363" }, Buffer.from(s.signature, "hex"))));
}

// ---------------------------------------------------------------- the tree

const releaseFile = (version, platform) => `v${version}/release-${platform}.json`;
function readRelease(tree, version, platform, source) {
  const file = path.join(tree, releaseFile(version, platform));
  if (!fs.existsSync(file)) refuse(`There is no signed release ${version} for ${platform} in this tree.`);
  const r = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!verified(source.releaseKeys, RELEASE, r.release, r.releaseSignatures)) refuse(`The signature of ${releaseFile(version, platform)} is not one that Walia trusts.`);
  return r;
}

function writeWhole(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const beside = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(beside, text);
  fs.renameSync(beside, file);
}

/** Copies the packages under their names for the feed and signs what they are. A version is said once: other packages
 * need another number. The same again is no second release, so an interrupted step can be repeated. */
function addRelease(tree, folder, { key, source, version, channels, notes, schema, minVersion, minSystem, now = Date.now(), platform = "windows-x86_64" }) {
  trusted(source, "release", key);
  if (!isVersion(version)) refuse("A version is three numbers, such as 0.5.1.");
  const place = path.join(tree, `v${version}`);
  const before = fs.existsSync(path.join(tree, releaseFile(version, platform))) ? JSON.parse(readRelease(tree, version, platform, source).release) : null;
  const list = products(platform, version), mac = platform === MAC, linux = platform === LINUX;
  if (linux && minSystem !== 0) refuse("A DEB cannot require a Windows build.");
  if (mac && !(minSystem >= 1100 && minSystem < 10000)) refuse("The oldest macOS is written as 1200 for 12.0.");
  const missing = list.filter(([, name]) => !fs.existsSync(path.join(folder, name)));
  if (missing.length) refuse(`The packed release is incomplete: ${missing.map(m => m[1]).join(", ")} is not there.`);
  const sums = new Map(fs.readFileSync(path.join(folder, mac ? `${macName(version)}.sha256` : "SHA256SUMS.txt"), "utf8").split(/\r?\n/).map(l => /^([0-9a-f]{64})  (.+)$/.exec(l)).filter(Boolean).map(m => [m[2], m[1]]));
  const unpacked = linux ? debSize(path.join(folder, debName(version)), version) : unpackedSize(path.join(folder, mac ? macName(version) : "Walia Portable.zip"));
  fs.mkdirSync(place, { recursive: true });
  const packages = list.map(([kind, name, called]) => {
    const from = path.join(folder, name), to = path.join(place, called(version));
    const sum = fileSha(from);
    if (sums.get(name) !== sum) refuse(`${name} is not the file that ${mac ? "its .sha256 file" : "SHA256SUMS.txt"} names.`);
    if (!before) fs.copyFileSync(from, to);
    else if (!fs.existsSync(to) || fileSha(to) !== sum) refuse(`Walia ${version} is already released in this tree. A change needs a new version number.`);
    if (fileSha(to) !== sum) refuse(`The copy of ${name} differs.`);
    return { kind, file: `v${version}/${called(version)}`, bytes: fs.statSync(to).size, sha256: sum, unpacked };
  });
  const release = releaseText({ version, platform, channels, notes, schema, minVersion, minSystem, packages, now: before?.releasedAt ?? now });
  if (before) {
    if (release !== JSON.stringify(before)) refuse(`Walia ${version} is already released in this tree. A change needs a new version number.`);
    return before;
  }
  writeWhole(path.join(place, mac ? "SHA256SUMS-macos.txt" : linux ? "SHA256SUMS-linux.txt" : "SHA256SUMS.txt"), packages.map(p => `${p.sha256}  ${path.posix.basename(p.file)}\n`).join(""));
  writeWhole(path.join(tree, releaseFile(version, platform)), JSON.stringify({ release, releaseSignatures: sign(key, RELEASE, release) }, null, 1) + "\n");
  return JSON.parse(release);
}

const feedFile = (channel, platform) => `feed/${channel}-${platform}.json`;
/** Says that a version is the current one of a channel. Everything it names must be here and right first. What was
 * said last may not be dated later: a Walia that heard it takes nothing that was said before it. */
function pointChannel(tree, channel, version, { key, source, days = MOST_DAYS, now = Date.now(), platform = "windows-x86_64" }) {
  if (!CHANNELS.includes(channel)) refuse(`Channels are ${CHANNELS.join(" and ")}.`);
  trusted(source, "freshness", key);
  const r = readRelease(tree, version, platform, source);
  checkPackages(JSON.parse(r.release), file => { const f = path.join(tree, file); return fs.existsSync(f) ? { bytes: fs.statSync(f).size, sha256: fileSha(f), start: head(f) } : null; });
  const freshness = freshnessText({ release: r.release, channel, days, now });
  const file = path.join(tree, feedFile(channel, platform));
  let before = 0;
  try { before = JSON.parse(JSON.parse(fs.readFileSync(file, "utf8")).freshness).issuedAt; } catch { /* None, or one that no Walia could read either. */ }
  if (before > JSON.parse(freshness).issuedAt) refuse(`The ${channel} feed is dated ${new Date(before).toISOString()}. That is later than what this PC would say now, and no Walia would take it. Check the clock of this PC.`);
  const text = JSON.stringify({ walia: "update-feed/1", ...r, freshness, freshnessSignatures: sign(key, FRESHNESS, freshness) }, null, 1) + "\n";
  if (Buffer.byteLength(text) > MOST_FEED) refuse(`The ${channel} feed is too long. Walia reads ${MOST_FEED / 1024} KB at most.`);
  writeWhole(file, text);
  return JSON.parse(freshness);
}

function head(file) {
  const fd = fs.openSync(file, "r");
  try { const b = Buffer.alloc(8); fs.readSync(fd, b); return b.toString("hex"); } finally { fs.closeSync(fd); }
}

function checkPackages(release, look) {
  if (release.platform === LINUX && (release.packages.length !== 1 ||
      release.packages[0].file !== `v${release.version}/${debName(release.version)}`)) refuse("Unexpected Linux package.");
  for (const [kind, , , start] of products(release.platform, release.version)) {
    const p = release.packages.find(x => x.kind === kind);
    if (!p) refuse(`Walia ${release.version} has no ${kind} package.`);
    const f = look(p.file);
    if (!f) refuse(`${p.file} is not there. Nothing is offered that cannot be downloaded.`);
    if (f.bytes !== p.bytes || f.sha256 !== p.sha256 || !f.start.startsWith(start)) refuse(`${p.file} is not the signed file.`);
  }
}

/** One feed file as Walia would read it. `evenExpired` is for the owner, who says it anew by hand after a pause. */
function readFeed(text, source, channel, platform, now, evenExpired = false) {
  const e = JSON.parse(text);
  if (e.walia !== "update-feed/1") refuse("That is not a feed of this kind.");
  if (!verified(source.releaseKeys, RELEASE, e.release, e.releaseSignatures) || !verified(source.freshnessKeys, FRESHNESS, e.freshness, e.freshnessSignatures)) refuse(`The signatures of the ${channel} feed are not ones that Walia trusts.`);
  const r = JSON.parse(e.release), f = JSON.parse(e.freshness);
  if (f.release !== sha(e.release) || f.version !== r.version || f.channel !== channel || f.platform !== platform || r.platform !== platform || !r.channels.includes(channel)) refuse(`The ${channel} feed contradicts itself.`);
  if (f.issuedAt > now) refuse(`The ${channel} feed is dated in the future.`);
  if (f.expiresAt <= now && !evenExpired) refuse(`The ${channel} feed has run out. Refresh it by hand (docs/WINDOWS-UPDATES.md).`);
  if (f.expiresAt - f.issuedAt > MOST_DAYS * DAY) refuse(`The ${channel} feed holds too long.`);
  return { release: r, freshness: f };
}

/** Says anew what every channel offers, and nothing else. What was not signed by us is not signed by us now. */
function refreshTree(tree, { key, source, days = MOST_DAYS, now = Date.now(), platform = "windows-x86_64", evenExpired = false, only = CHANNELS }) {
  const said = {};
  for (const channel of only) {
    const file = path.join(tree, feedFile(channel, platform));
    if (!fs.existsSync(file)) continue;
    const { release, freshness } = readFeed(fs.readFileSync(file, "utf8"), source, channel, platform, now, evenExpired);
    if (sha(readRelease(tree, release.version, platform, source).release) !== freshness.release) refuse(`The ${channel} feed is about another ${release.version} than this tree.`);
    said[channel] = pointChannel(tree, channel, release.version, { key, source, days, now, platform });
  }
  return said;
}

/** Points `channels` to `version`, says anew what the others offer, and checks the whole. */
async function offer(tree, version, channels, { back = false, ...more }) {
  const { source, now = Date.now(), platform = "windows-x86_64" } = more;
  if (!channels.length || channels.some(c => !CHANNELS.includes(c))) refuse(`Channels are ${CHANNELS.join(" and ")}.`);
  for (const channel of channels) {
    const file = path.join(tree, feedFile(channel, platform));
    if (!fs.existsSync(file) || back) continue;
    const present = readFeed(fs.readFileSync(file, "utf8"), source, channel, platform, now, true).release.version;
    if (compare(present, version) > 0) refuse(`${channel} offers Walia ${present} already. To take a version back, say so with --back.`);
  }
  refreshTree(tree, { ...more, evenExpired: true, only: CHANNELS.filter(c => !channels.includes(c)) });
  for (const channel of channels) pointChannel(tree, channel, version, more);
  return check(tree, { source, now, platform });
}

/** Reads files below a folder or an https address. Null for one that is not there. */
function reader(where, fetcher = fetch, pause = 2000) {
  if (!/^https:\/\//.test(where)) return async (file) => { const f = path.join(where, file); return fs.existsSync(f) ? fs.readFileSync(f) : null; };
  const base = where.endsWith("/") ? where : `${where}/`;
  return async (file) => {
    for (let left = 4; ; left--) {
      let trouble;
      try {
        const answer = await fetcher(base + file, { redirect: "follow", cache: "no-store" });
        if (answer.status === 404) return null;
        if (answer.ok) return Buffer.from(await answer.arrayBuffer());
        trouble = `the server answered with ${answer.status}`;
      } catch (e) { trouble = `the server could not be reached (${e.cause?.code ?? e.message})`; }
      if (!left) refuse(`${file}: ${trouble}.`);
      await new Promise(go => setTimeout(go, pause));
    }
  };
}

/** An address of our own only forwards. If it leads anywhere but to the repository that is written to, people would be
 * offered nothing, or something else, and the steps would look at the wrong files. */
async function leadsTo(address, repository, { fetcher = fetch } = {}) {
  const there = `https://github.com/${repository}/releases/download/`;
  if (address === there) return;
  for (const file of ["feed/stable-windows-x86_64.json", "v0.0.0/Walia-0.0.0-x64-setup.exe"]) {
    let answer;
    try { answer = await fetcher(address + file, { redirect: "manual", cache: "no-store" }); } catch (e) { refuse(`${address} could not be reached (${e.cause?.code ?? e.message}). Is its name set up at the domain, and the project deployed? docs/WINDOWS-UPDATES.md has the steps.`); }
    const to = answer.headers.get("location");
    if (![301, 302, 307, 308].includes(answer.status) || to !== there + file) refuse(`${address}${file} leads to ${to ?? `nothing (the server answered with ${answer.status})`}, not to ${there}${file}. Nothing was changed.`);
  }
}

const lost = (channel) => `There is no ${channel} feed, but there is the other one. An upload that broke off can have taken it away, and whoever is on ${channel} is told that the look for updates fails. Offer ${channel} its version again (scripts/release.ps1 offer). A first version goes on both channels.`;

/** What the server offers now, whole, as a tree on this PC. False when it offers nothing yet. */
async function fetchTree(address, tree, { source, now = Date.now(), platform = "windows-x86_64", evenExpired = false, more = null, known = null, fetcher, pause }) {
  if (fs.existsSync(tree) && fs.readdirSync(tree).length) refuse(`${tree} is not empty.`);
  const load = reader(address, fetcher, pause);
  const versions = new Set(more ? [more] : []);
  const missing = [];
  let any = false;
  for (const channel of CHANNELS) {
    const place = feedFile(channel, platform), raw = await load(place);
    if (!raw) { missing.push(channel); continue; }
    any = true;
    versions.add(readFeed(raw.toString("utf8"), source, channel, platform, now, evenExpired).release.version);
    writeWhole(path.join(tree, place), raw);
    writeWhole(path.join(tree, "before", place), raw);
  }
  // An upload that broke off can have taken a channel away. Nobody would notice that it is not there any more.
  for (const channel of missing) {
    const file = known && path.join(known, feedFile(channel, platform));
    if (!file || !fs.existsSync(file)) continue;
    const { version } = readFeed(fs.readFileSync(file, "utf8"), source, channel, platform, now, true).release;
    if (version !== more) refuse(`The server has no ${channel} feed, but it was offering Walia ${version}. Put that back first: ${file}`);
  }
  if (any && missing.length && !more) refuse(lost(missing[0]));
  for (const version of versions) {
    const statement = await load(releaseFile(version, platform));
    if (!statement) refuse(`${releaseFile(version, platform)} is not on the server.`);
    writeWhole(path.join(tree, releaseFile(version, platform)), statement);
    for (const p of JSON.parse(readRelease(tree, version, platform, source).release).packages) {
      const data = await load(p.file);
      if (!data || sha(data) !== p.sha256) refuse(`${p.file} on the server is ${data ? "not the signed file" : "not there"}. Nothing is offered that cannot be downloaded.`);
      writeWhole(path.join(tree, p.file), data);
    }
  }
  return any;
}

/** The feed on the server is still the one that `fetchTree` took: nobody published or refreshed meanwhile. */
async function unchanged(address, tree, { platform = "windows-x86_64", fetcher, pause } = {}) {
  const load = reader(address, fetcher, pause);
  for (const channel of CHANNELS) {
    const file = path.join(tree, "before", feedFile(channel, platform)), present = await load(feedFile(channel, platform));
    const was = fs.existsSync(file) ? fs.readFileSync(file) : null;
    if ((was ? sha(was) : "") !== (present ? sha(present) : "")) refuse(`The ${channel} feed was changed meanwhile, by another PC or the daily job. Nothing was uploaded. Run this step again.`);
  }
}

/** A tree on this PC or the server itself: every channel that is there, with every package it names. With `like` it
 * has to say exactly what that tree says. */
async function check(where, { source, now = Date.now(), platform = "windows-x86_64", like = null, fetcher, pause }) {
  const load = reader(where, fetcher, pause);
  const found = {};
  for (const channel of CHANNELS) {
    const wanted = like && path.join(like, feedFile(channel, platform));
    const raw = await load(feedFile(channel, platform));
    if (like && (raw ? sha(raw) : "") !== (fs.existsSync(wanted) ? fileSha(wanted) : "")) refuse(`The ${channel} feed there is not the one that was sent.`);
    if (!raw) continue;
    const feed = readFeed(raw.toString("utf8"), source, channel, platform, now);
    const files = {};
    for (const p of feed.release.packages) { const b = await load(p.file); if (b) files[p.file] = { bytes: b.length, sha256: sha(b), start: b.subarray(0, 8).toString("hex") }; }
    checkPackages(feed.release, file => files[file]);
    found[channel] = feed;
  }
  if (!found.stable && !found.beta) refuse("There is no feed here.");
  if (!found.stable) refuse(lost("stable"));
  // Somebody on Beta must never get less than everybody else has.
  if ((!found.beta || compare(found.beta.release.version, found.stable.release.version) < 0)) refuse(`Beta is behind Stable. Point it to ${found.stable.release.version} as well.`);
  return found;
}

/** The ids of the keys of a source, as a program names the ones it was built with (`Walia.exe --build-info`). */
const idsOf = (keys) => keys.map(k => keyId(Buffer.from(k, "hex")));

module.exports = { Refused, RELEASE, FRESHNESS, RESERVE, DAY, CHANNELS, WINDOWS, addRelease, check, compare, createKey, createKeys, fetchTree, freshnessText, giveJobKey, isVersion, keyId, leadsTo, notesFor, offer, openKey, pointChannel, readFeed, readSource, refreshTree, releaseText, sha, sign, trustKeys, unchanged, unpackedSize, writeWhole };

// ---------------------------------------------------------------- the command

function askSecret(question) {
  if (!process.stdin.isTTY) refuse("A passphrase is needed. Run this in a terminal, or set WALIA_UPDATE_PASSPHRASE for a job without a person.");
  return new Promise((done, stop) => {
    process.stderr.write(question);
    process.stdin.setRawMode(true);
    process.stdin.setEncoding("utf8").resume();
    let text = "";
    process.stdin.on("data", function hear(chunk) {
      for (const c of chunk) {
        if (c === "\u0003") { process.stdin.setRawMode(false); process.stderr.write("\n"); stop(new Refused("Stopped.")); return; }
        if (c === "\r" || c === "\n") {
          process.stdin.off("data", hear); process.stdin.setRawMode(false); process.stdin.pause(); process.stderr.write("\n");
          return done(text);
        }
        text = c === "\b" || c === "\u007f" ? text.slice(0, -1) : text + c;
      }
    });
  });
}

function askLine(question) {
  if (!process.stdin.isTTY) return Promise.resolve("");
  const lines = require("node:readline").createInterface({ input: process.stdin, output: process.stderr });
  return new Promise(done => lines.question(question, text => { lines.close(); done(text.trim()); }));
}

/** Everything that a person does once, in one go. */
async function makeKeys(folder, options) {
  const source = path.resolve(options.source ?? SOURCE), known = JSON.parse(fs.readFileSync(source, "utf8"));
  // Before anything is asked: keys that nobody could put anywhere would only be confusing.
  if (known.releaseKeys.length || known.freshnessKeys.length) trustKeys(source, {});
  const place = path.resolve(folder ?? path.join(os.homedir(), "Walia Update Keys"));
  const say = (text = "") => process.stderr.write(`${text}\n`);
  say("WALIA UPDATE KEYS");
  say();
  say("These keys prove that an update really comes from you. They are made on this PC,");
  say("locked with a passphrase that only you know, and sent nowhere.");
  say();
  say("1 of 2  A second copy");
  say("        Plug in a USB stick and type its letter, such as E:");
  say("        Or press Enter and copy the folder yourself later.");
  let second = options.second ?? await askLine("        Second copy in: ");
  if (second) {
    if (/^[A-Za-z]:?$/.test(second)) second = `${second[0]}:\\`;
    second = path.resolve(second);
    if (!fs.existsSync(second)) refuse(`${second} is not there. Nothing was made. Start again.`);
    second = path.join(second, "Walia Update Keys");
  }
  say();
  say("2 of 2  Your passphrase");
  say("        At least 14 characters, such as five random words. Save it in your password");
  say("        manager first: nobody can recover it. Nothing shows while you type.");
  const passphrase = process.env.WALIA_UPDATE_PASSPHRASE || await askSecret("        New passphrase: ");
  if (passphrase.length < 14) refuse("The passphrase needs at least 14 characters. Nothing was made. Start again.");
  if (!process.env.WALIA_UPDATE_PASSPHRASE && passphrase !== await askSecret("        The same again: ")) refuse("The two passphrases differ. Nothing was made. Start again.");
  const made = createKeys(place, second || null, passphrase);
  trustKeys(source, made);
  say();
  say("DONE. Every key was read back and opened with your passphrase.");
  say();
  say(`  In use       ${place}`);
  say(`  Second copy  ${second || "none yet. Copy the folder above to a USB stick."}`);
  say(`  Reserve      ${path.join(second || place, RESERVE)}`);
  say(second ? "               Unplug the stick now and keep it somewhere safe." : "               Move this folder to a USB stick as well, and keep it somewhere safe.");
  say();
  say("Walia's build now knows the public halves, which are no secret. Tell Claude that the");
  say("keys are made. Never send anybody the key files or the passphrase, Claude neither.");
}

async function keysFrom(options, role, source) {
  const { WALIA_UPDATE_KEY: first, WALIA_UPDATE_PASSPHRASE: words, WALIA_UPDATE_NEXT_KEY: next, WALIA_UPDATE_NEXT_PASSPHRASE: nextWords } = process.env;
  // A scheduled job has the keys as secrets of its own, never as files.
  const given = options.key?.length ? options.key.map(file => [fs.readFileSync(file, "utf8"), words]) : [[first, words], [next, nextWords]].filter(([text]) => text);
  if (!given.length) refuse("Name the key file with --key.");
  const keys = [];
  for (const [text, passphrase] of given) {
    let about;
    try { about = JSON.parse(text); } catch { refuse("That is not a key file of this tool."); }
    keys.push(openKey(text, role, about.rehearsal ? null : passphrase || await askSecret(`Passphrase of the ${role} key ${about.id}: `)));
  }
  trusted(source, role, keys);
  return keys;
}

const SWITCHES = ["back", "even-expired", "next"];
const until = (channel, version, f) => console.log(`${channel}: Walia ${version}, until ${new Date(f.expiresAt).toISOString()}`);

async function main([command, ...rest]) {
  const options = {}, args = [];
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i].startsWith("--") && rest[i].slice(2);
    if (!name) args.push(rest[i]);
    else if (SWITCHES.includes(name)) options[name] = true;
    else if (name === "key") (options.key ??= []).push(rest[++i]);
    else options[name] = rest[++i];
  }
  const source = () => readSource(options.source);
  const days = options.days ? Number(options.days) : MOST_DAYS;
  const platform = options.platform ?? "windows-x86_64", mac = platform === MAC, linux = platform === LINUX;
  products(platform, "0.0.0");
  if (command === "keys") await makeKeys(args[0], options);
  else if (command === "job-key") {
    const [repository] = args;
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository ?? "") || options.key?.length !== 1) refuse("Name the release repository (owner/name) and the freshness key with --key.");
    const text = fs.readFileSync(options.key[0], "utf8"), s = source();
    if (!s.freshnessKeys.includes(JSON.parse(text).public)) refuse("Walia does not trust this freshness key: it is not in the update source of this build.");
    giveJobKey(repository, text, process.env.WALIA_UPDATE_PASSPHRASE || await askSecret(`Passphrase of the freshness key ${JSON.parse(text).id}: `), (words, input) => runGh(options.gh ?? "gh", words, input), options.next);
    console.log(`The daily job of ${repository} has its key.`);
  } else if (command === "key") {
    const [role, file] = args;
    if (!file) refuse("Name the role (release or freshness) and a new file.");
    const target = path.resolve(file);
    if (fs.existsSync(target)) refuse("That file is there already. A key is never written over.");
    if (!path.relative(ROOT, target).startsWith("..") && !path.isAbsolute(path.relative(ROOT, target))) refuse("Keep the key outside this repository.");
    const passphrase = process.env.WALIA_UPDATE_PASSPHRASE || await askSecret("New passphrase (at least 14 characters): ");
    if (!process.env.WALIA_UPDATE_PASSPHRASE && passphrase !== await askSecret("The same again: ")) refuse("The two passphrases differ.");
    const text = createKey(role, passphrase);
    openKey(text, role, passphrase);
    fs.writeFileSync(target, text, { flag: "wx", mode: 0o600 });
    console.log(`Written: ${target}\nKeep a second copy somewhere safe. A Walia that is already installed trusts no other key for this.\n\nPublic half for ${role}Keys in src-tauri/update-source.json (this is no secret):\n${JSON.parse(text).public}`);
  } else if (command === "release") {
    const [tree, folder] = args;
    const s = source();
    const config = JSON.parse(fs.readFileSync(path.join(ROOT, mac ? "src-tauri/tauri.macos.conf.json" : linux ? "src-tauri/tauri.linux.conf.json" : "package.json"), "utf8"));
    const version = options.version ?? config.version;
    const r = addRelease(tree, folder, {
      key: await keysFrom(options, "release", s), source: s, platform, version, channels: (options.channels ?? "stable,beta").split(","),
      notes: notesFor(fs.readFileSync(options.notes ?? path.join(ROOT, "docs", mac ? "MAC-WHATS-NEW.md" : linux ? "LINUX-WHATS-NEW.md" : "WHATS-NEW.md"), "utf8"), version),
      schema: Number(options.schema), minVersion: options["min-version"] ?? (mac ? "0.7.0" : "0.5.0"), minSystem: Number(options["min-system"] ?? (mac ? 1200 : linux ? 0 : 17763)),
    });
    console.log(`Signed: Walia ${r.version} for ${r.channels.join(" and ")}. Nobody is offered it yet: "point" does that.`);
  } else if (command === "point") {
    const [tree, channel, version] = args;
    const s = source();
    until(channel, version, pointChannel(tree, channel, version, { key: await keysFrom(options, "freshness", s), source: s, platform, days }));
  } else if (command === "offer") {
    const [tree, version, channels] = args;
    const s = source();
    const found = await offer(tree, version, (channels ?? "").split(",").filter(Boolean), { key: await keysFrom(options, "freshness", s), source: s, platform, days, back: options.back });
    for (const [channel, f] of Object.entries(found)) until(channel, f.release.version, f.freshness);
  } else if (command === "refresh") {
    const s = source();
    const said = refreshTree(args[0], { key: await keysFrom(options, "freshness", s), source: s, platform, days, evenExpired: options["even-expired"] });
    if (!Object.keys(said).length) refuse("There is no feed here.");
    for (const [channel, f] of Object.entries(said)) until(channel, f.version, f);
  } else if (command === "fetch") {
    const [address, tree] = args;
    if (!tree) refuse("Name the address and a new folder.");
    const any = await fetchTree(address, tree, { platform, source: source(), more: options.with ?? null, known: options.known ?? null, evenExpired: options["even-expired"] });
    console.log(any ? `What is offered at ${address} is in ${tree}.` : `Nothing is offered at ${address} yet.`);
  } else if (command === "built-with") {
    // A program that trusts other keys than this checkout would refuse what is signed now.
    const s = source(), told = JSON.parse(Buffer.from(args[0] ?? "", "base64").toString("utf8"));
    for (const [name, wanted] of [["releaseKeys", idsOf(s.releaseKeys)], ["freshnessKeys", idsOf(s.freshnessKeys)]]) {
      if ([...(told?.[name] ?? [])].sort().join() !== wanted.sort().join()) refuse("The tested program trusts other keys than src-tauri/update-source.json names. Build and test it again.");
    }
    if (told.feed !== s.feed) refuse("The tested program looks for updates elsewhere than src-tauri/update-source.json says. Build and test it again.");
    console.log("The program trusts exactly the keys of this checkout.");
  } else if (command === "leads-to") {
    await leadsTo(args[0], args[1]);
    console.log(`${args[0]} leads to the releases of ${args[1]}.`);
  } else if (command === "unchanged") {
    await unchanged(args[0], args[1], { platform });
  } else if (command === "check") {
    for (const [channel, f] of Object.entries(await check(args[0], { platform, source: source(), like: options.like ?? null }))) {
      console.log(`${channel}: Walia ${f.release.version}, ${f.release.packages.length} packages are there and are the signed ones, until ${new Date(f.freshness.expiresAt).toISOString()}`);
    }
  } else refuse("Commands: keys, key, job-key, release, point, offer, refresh, check, fetch, unchanged, leads-to, built-with. The head of this file has them in full.");
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e instanceof Refused ? e.message : e); process.exitCode = 1; });
