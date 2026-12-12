import {
  Atom, Binary, BookOpen, Box, Braces, CalendarDays, Captions, ChartPie, CodeXml, Coffee, ContactRound,
  Container, createLucideIcon, Database, Disc3, DraftingCompass, File, FileDiff, FileText, Gem, GitBranch,
  Globe, Hash, Image, ImagePlay, KeyRound, Layers2, LockKeyhole, Mail, Music2, Notebook, Package, PenTool,
  ScrollText, Settings, ShieldCheck, SlidersHorizontal, SquarePlay, SquareTerminal, Table2, Terminal, Type,
  type LucideIcon,
} from "lucide-react";
import { ICON } from "../icon-size";
import "./file-type-icon.css";

// Leave the left edge open for the Office letter, even at the 14px tree size.
const officePage = "M6 6v-.5A2.5 2.5 0 0 1 8.5 3H18a2.5 2.5 0 0 1 2.5 2.5v13A2.5 2.5 0 0 1 18 21H8.5A2.5 2.5 0 0 1 6 18.5V18";
const Spreadsheet = createLucideIcon("spreadsheet", [
  ["path", { d: officePage, key: "page" }],
  ["path", { d: "M13 3v18M10.5 12h10M3 9.5l4.5 5m0-5-4.5 5", key: "grid" }],
]);
const Word = createLucideIcon("word-document", [
  ["path", { d: officePage, key: "page" }],
  ["path", { d: "m2 9 2 6 2.5-5 2.5 5 2-6m3-1h3m-3 4h3m-3 4h3", key: "lines" }],
]);
const Slides = createLucideIcon("slides", [
  ["path", { d: officePage, key: "page" }],
  ["path", { d: "M4 15V9h3a2 2 0 0 1 0 4H4m9-5v5h5a5 5 0 0 0-5-5Z", key: "chart" }],
]);
const Pdf = createLucideIcon("pdf", [
  ["path", { d: "M10 4c0 5 5 14 10 13 3-.6 1.8-4-2-4-5 0-15 3.5-15 6.5 0 2.5 3 2 5-.8C11 14.5 14 6 13 4c-.7-1.8-3-1.5-3 0Z", key: "loop" }],
]);
const Markdown = createLucideIcon("markdown", [
  ["path", { d: "M2.5 18V6l5 7 5-7v12M19 6v12m-3-3 3 3 3-3", key: "mark" }],
]);
const Archive = createLucideIcon("zipped-file", [
  ["rect", { x: "4", y: "2.5", width: "16", height: "19", rx: "3", key: "page" }],
  ["path", { d: "M11 6h2m-2 3h2m-2.5 3h3l1.5 5H9z", key: "zipper" }],
]);
const Python = createLucideIcon("python", [
  ["path", { d: "M5 16c-4 0-4-8 1-8h5M8 8V5q0-2.5 4-2.5T16 5v4q0 2-2 2h-4q-3 0-3 3v2", key: "upper" }],
  ["path", { d: "M19 8c4 0 4 8-1 8h-5m3 0v3q0 2.5-4 2.5T8 19v-4q0-2 2-2h4q3 0 3-3V8", stroke: "var(--file-icon-gold)", key: "lower" }],
]);
const letterS = "M21 7c-2-2-7-1.5-7 2 0 3.5 7 2.5 7 6s-5 4-8 1.5";
const JavaScript = createLucideIcon("javascript", [
  ["path", { d: "M9 6v9a3 3 0 0 1-6 0" + letterS, key: "js" }],
]);
const TypeScript = createLucideIcon("typescript", [
  ["path", { d: "M2 6h9M6.5 6v12" + letterS, key: "ts" }],
]);
const Vue = createLucideIcon("vue", [
  ["path", { d: "M2 4.5h6.5l3.5 6 3.5-6H22L12 21z", key: "v" }],
]);

type Ink = "blue" | "green" | "orange" | "red" | "gold" | "cyan" | "violet" | "pink";

// Appearance only. Opening and preview support are decided by the desktop.
const types = {
  spreadsheet: [Spreadsheet, "green", "xls xlsx xlsb xlsm xlt xltx xltm ods numbers et ett"],
  table: [Table2, "green", "csv tsv"],
  word: [Word, "blue", "doc docx docm dotx dotm odt pages wps wpt"],
  slides: [Slides, "orange", "ppt pptx pptm potx potm pps ppsx ppsm odp key dps dpt"],
  pdf: [Pdf, "red", "pdf"],
  text: [FileText, null, "txt text rtf"],
  markdown: [Markdown, null, "md markdown mdx mdown"],
  book: [BookOpen, null, "epub mobi azw azw3"],
  mail: [Mail, null, "eml msg mbox"],
  calendar: [CalendarDays, null, "ics ical"],
  contact: [ContactRound, null, "vcf vcard"],

  image: [Image, null, "png jpg jpeg jpe webp bmp tif tiff heic heif avif ico icns raw dng cr2 nef jxl"],
  gif: [ImagePlay, null, "gif apng"],
  vector: [PenTool, "orange", "svg svgz ai eps"],
  layers: [Layers2, "blue", "psd psb"],
  design: [PenTool, "violet", "fig sketch xd"],
  video: [SquarePlay, null, "mp4 webm mov m4v mkv avi flv mpg mpeg m2ts wmv ogv 3gp"],
  audio: [Music2, null, "mp3 m4a wav aac flac ogg opus aiff aif wma mid midi m3a"],
  subtitles: [Captions, null, "srt vtt ass ssa lrc"],
  font: [Type, null, "ttf otf woff woff2 ttc eot"],
  model: [Box, null, "obj stl gltf glb fbx usd usdz ply step stp 3mf"],
  blender: [Box, "orange", "blend"],
  cad: [DraftingCompass, null, "dwg dxf"],

  web: [Globe, "orange", "html htm xhtml mhtml mht"],
  css: [Hash, "blue", "css less"],
  sass: [Hash, "pink", "scss sass"],
  javascript: [JavaScript, "gold", "js cjs mjs"],
  typescript: [TypeScript, "blue", "ts cts mts"],
  react: [Atom, "cyan", "jsx tsx"],
  vue: [Vue, "green", "vue"],
  python: [Python, "blue", "py pyw pyi pyx"],
  notebook: [Notebook, "orange", "ipynb"],
  java: [Coffee, "red", "java"],
  ruby: [Gem, "red", "rb erb"],
  rust: [Settings, "orange", "rs"],
  go: [CodeXml, "cyan", "go"],
  php: [CodeXml, "violet", "php phtml"],
  code: [CodeXml, null, "c cc cpp cxx h hpp cs swift kt kts lua dart r scala pl m mm ex exs svelte astro"],
  shell: [Terminal, null, "sh bash zsh fish bat cmd"],
  powershell: [SquareTerminal, "blue", "ps1 psd1 psm1"],
  json: [Braces, "gold", "json json5 jsonc jsonl ndjson geojson"],
  xml: [CodeXml, "orange", "xml xsl xslt xsd plist"],
  sql: [Database, "blue", "sql"],
  database: [Database, null, "db db3 sqlite sqlite3 mdb accdb"],
  data: [ChartPie, null, "parquet arrow feather"],
  config: [SlidersHorizontal, null, "yaml yml toml ini cfg conf config env properties"],
  log: [ScrollText, null, "log"],
  git: [GitBranch, "orange", "gitignore gitattributes gitmodules"],
  patch: [FileDiff, null, "diff patch"],
  docker: [Container, "blue", "dockerfile dockerignore"],
  lock: [LockKeyhole, null, "lock lockb"],

  archive: [Archive, null, "zip rar 7z tar gz tgz bz2 tbz2 xz txz zst lz lz4 cab"],
  installer: [Package, null, "exe msi apk aab pkg deb rpm appimage jar whl vsix"],
  disk: [Disc3, null, "dmg iso img vhd vhdx"],
  binary: [Binary, null, "bin dll dylib so wasm o pyc pyo class"],
  certificate: [ShieldCheck, null, "cer crt csr der p7b"],
  key: [KeyRound, null, "pem p12 pfx pub ppk gpg asc"],
  file: [File, null, ""],
} as const satisfies Record<string, readonly [LucideIcon, Ink | null, string]>;

type Kind = keyof typeof types;
const extensions = new Map<string, Kind>();
for (const kind of Object.keys(types) as Kind[]) {
  const suffixes = types[kind][2];
  if (suffixes) for (const suffix of suffixes.split(" ")) extensions.set(suffix, kind);
}

const specialNames = new Map<string, Kind>([
  [".gitignore", "git"], [".gitattributes", "git"], [".gitmodules", "git"],
  ["dockerfile", "docker"], [".dockerignore", "docker"], ["makefile", "shell"],
  [".env", "config"], [".editorconfig", "config"], [".npmrc", "config"],
  [".bashrc", "shell"], [".zshrc", "shell"], [".profile", "shell"],
]);

export function fileTypeForName(name: string, fallback: Kind = "file"): Kind {
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1).toLowerCase();
  if (base.startsWith(".env.")) return "config";
  const dot = base.lastIndexOf(".");
  return specialNames.get(base) ?? (dot > 0 ? extensions.get(base.slice(dot + 1)) : undefined) ?? fallback;
}

export function FileTypeIcon({ name, size = ICON.md, fallback }: {
  name: string;
  size?: number;
  fallback?: "image" | "video";
}) {
  const kind = fileTypeForName(name, fallback);
  const [Icon, ink] = types[kind];
  return <Icon className="file-type-icon" data-file-type={kind} data-ink={ink}
    size={size} strokeWidth={1.75} aria-hidden="true" />;
}
