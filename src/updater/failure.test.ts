import { describe, expect, it } from 'vitest';
import { updateFailureLine, type UpdateStage } from './failure';

// The texts are what tauri-plugin-updater, reqwest, minisign, apk-updater and the deb install give
const CASES: [UpdateStage, unknown, string][] = [
  ['check', 'error sending request for url (https://github.com/o/r/releases/latest/download/latest.json)', 'kind=network'],
  ['check', 'Could not fetch a valid release JSON from the remote', 'kind=no_release'],
  ['check', 'error decoding response body', 'kind=bad_response'],
  ['check', 'missing field `platforms`', 'kind=bad_response'],
  ['check', 'the `signature` field was not set on the updater response', 'kind=bad_response'],
  ['check', 'the platform `windows-x86_64` was not found in the response `platforms` object', 'kind=no_platform'],
  ['check', Object.assign(new Error('GitHub に接続できません'), { status: 502 }), 'kind=http status=502'],
  ['check', { message: '最新のリリースを確認できません (HTTP 404)' }, 'kind=http status=404'],
  ['check', { message: 'Unable to resolve host "github.com": No address associated with hostname' }, 'kind=network'],
  ['download', '`Download request failed with status: 500 Internal Server Error`', 'kind=http status=500'],
  ['download', 'error decoding response body', 'kind=network'],
  ['download', 'error sending request for url (https://example.com/a?X-Amz-Signature=00)', 'kind=network'],
  ['download', 'The signature verification failed', 'kind=signature'],
  ['download', 'The signature was created with a different key than the one provided', 'kind=signature'],
  ['download', 'Invalid symbol 61, offset 3.', 'kind=signature'],
  ['download', 'The update was signed for version 1.0.0 but the update endpoint announced version 2.0.0.', 'kind=signature'],
  ['download', { message: 'ダウンロードに失敗しました (HTTP 403)' }, 'kind=http status=403'],
  ['download', { message: 'timeout' }, 'kind=network'],
  ['download', { message: 'ダウンロードした APK が壊れています' }, 'kind=package'],
  ['download', { message: 'write failed: ENOSPC (No space left on device)' }, 'kind=disk'],
  ['download', { message: 'pinohub で更新できませんでした（timeout）' }, 'kind=install'],
  ['install', 'アクセスが拒否されました。 (os error 5)', 'kind=os code=5'],
  ['install', 'ShellExecuteW failed with code 27', 'kind=install code=27'],
  ['install', 'dpkg failed: dpkg: error processing package x (--install): installed signature timeout', 'kind=install'],
  ['install', 'cannot write the package: Permission denied (os error 13)', 'kind=install code=13'],
  ['install', 'pkexec could not authorize the installation', 'kind=install'],
  ['install', 'invalid updater binary format', 'kind=package'],
  ['install', 'Failed to install package', 'kind=install'],
  ['install', new Error('インストールできませんでした'), 'kind=install'],
  ['install', undefined, 'kind=other'],
];

describe('updateFailureLine', () => {
  it.each(CASES)('%s: %s', (stage, error, rest) => {
    expect(updateFailureLine(stage, error)).toBe(`update-failed stage=${stage} ${rest}`);
  });

  it('takes the kind it is told', () => {
    expect(updateFailureLine('install', new Error('/home/taro (os error 13)'), 'save')).toBe('update-failed stage=install kind=save code=13');
  });

  it('copies nothing of the text', () => {
    const line = updateFailureLine('install', 'failed for /home/taro/secret and C:\\Users\\taro (os error 2) status: 999');
    expect(line).toBe('update-failed stage=install kind=os code=2');
  });
});
