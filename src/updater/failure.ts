// What the diagnostic log keeps of a failed update: fixed words and numbers only, never the text of the failure, which
// can hold URLs and paths. An app that records nothing else from the page can let this line through

export const UPDATE_STAGES = ['check', 'download', 'install'] as const;

export const UPDATE_FAILURE_KINDS = [
  'network',
  'http',
  'no_release',
  'bad_response',
  'no_platform',
  'signature',
  'package',
  'install',
  'disk',
  'os',
  'save',
  'other',
] as const;

export type UpdateStage = (typeof UPDATE_STAGES)[number];
export type UpdateFailureKind = (typeof UPDATE_FAILURE_KINDS)[number];

// Matched against what tauri-plugin-updater, reqwest, serde, minisign, apk-updater and the deb install say.
// The first match wins: a pattern further down may also match the text of one above
const KINDS: readonly [UpdateFailureKind, RegExp][] = [
  ['network', /^(error sending request|request or response body error|error following redirect)/],
  // The plugin hides the status when no endpoint answers with success
  ['no_release', /^Could not fetch a valid release JSON/],
  ['no_platform', /was not found in the response `platforms` object|None of the fallback platforms|^Unsupported |APK がありません/],
  [
    'bad_response',
    /^(missing field|invalid type|invalid value|unknown variant|invalid length|duplicate field)|on the updater response|while parsing|最新のリリースのタグを読めません/,
  ],
  ['disk', /ENOSPC|No space left/],
  ['package', /binary for the current target not found|invalid updater binary format|not a deb package|APK が壊れています/],
  [
    'install',
    /^dpkg failed|pkexec|^Failed to install|^Authentication failed|pinohub で更新できませんでした|インストールできませんでした|^cannot (make a folder for|write) the package|temporary directory|ShellExecuteW|sharing violation|associated with the installer|DDE transaction|specified DLL|out of memory or resources/,
  ],
  ['signature', /[Ss]ignature|minisign|signed for version|different key|^Invalid (symbol|last symbol|padding|input length)/],
  [
    'network',
    /Unable to resolve host|[Ff]ailed to connect|timeout|timed out|Connection (reset|refused|closed)|connection abort|unexpected end of stream|Network is unreachable|Failed to fetch|Load failed|NetworkError|SSL|CertPath|Trust anchor/,
  ],
];

function textOf(error: unknown): string {
  if (typeof error === 'string') return error;
  // Errors, and the `{ message }` that a rejected Android plugin command gives
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' ? message : '';
}

/** One log line, `update-failed stage=… kind=…`, followed by `status=` (HTTP) or `code=` (OS) when the failure has one */
export function updateFailureLine(stage: UpdateStage, error: unknown, known?: UpdateFailureKind): string {
  // A URL in the message can hold any of the words above (`X-Amz-Signature`)
  const text = textOf(error).replace(/\bhttps?:\/\/\S+/g, '');
  const own = (error as { status?: unknown } | null | undefined)?.status;
  const status = typeof own === 'number' ? own : Number(/(?:with status: |\(HTTP )(\d{3})/.exec(text)?.[1]);
  const httpStatus = Number.isInteger(status) && status >= 100 && status < 600 ? status : undefined;
  const code = /(?:\(os error |ShellExecuteW failed with code )(-?\d+)/.exec(text)?.[1];

  let kind: UpdateFailureKind;
  if (known) kind = known;
  else if (httpStatus !== undefined) kind = 'http';
  // A body that does not arrive whole: while checking it is the release information, which can also just be broken
  else if (text.startsWith('error decoding response body')) kind = stage === 'check' ? 'bad_response' : 'network';
  else kind = KINDS.find(([, pattern]) => pattern.test(text))?.[0] ?? (code === undefined ? 'other' : 'os');

  const numbers = [httpStatus === undefined ? '' : ` status=${httpStatus}`, code === undefined ? '' : ` code=${code}`];
  return `update-failed stage=${stage} kind=${kind}${numbers.join('')}`;
}
