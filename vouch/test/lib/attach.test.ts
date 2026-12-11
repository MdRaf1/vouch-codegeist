import { describe, expect, test } from 'vitest';
import { attachFileWithDeps, type AttachRequestInit } from '../../src/lib/attach';

describe('attachFileWithDeps', () => {
  test('uploads multipart form-data with X-Atlassian-Token: no-check and returns parsed attachment', async () => {
    const calls: Array<{ path: string; init?: AttachRequestInit }> = [];
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4

    const result = await attachFileWithDeps(
      'VCH-3',
      'invoice-001.pdf',
      bytes,
      'application/pdf',
      async (path, init) => {
        calls.push({ path, init });
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: '10455',
              filename: 'invoice-001.pdf',
              mimeType: 'application/pdf',
              size: bytes.byteLength,
            },
          ],
          text: async () => '[]',
        };
      }
    );

    expect(result).toEqual({
      id: '10455',
      filename: 'invoice-001.pdf',
      mimeType: 'application/pdf',
      size: 8,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/rest/api/3/issue/VCH-3/attachments');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers?.Accept).toBe('application/json');
    expect(calls[0].init?.headers?.['X-Atlassian-Token']).toBe('no-check');
    expect(calls[0].init?.headers?.['Content-Type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(calls[0].init?.body).toBeInstanceOf(ArrayBuffer);

    const bodyText = new TextDecoder('utf-8').decode(calls[0].init!.body as ArrayBuffer);
    expect(bodyText).toContain('filename="invoice-001.pdf"');
    expect(bodyText).toContain('%PDF-1.4');
  });

  test('throws with status and response text on non-ok response', async () => {
    await expect(
      attachFileWithDeps(
        'VCH-3',
        'bad.pdf',
        new Uint8Array([1, 2, 3]),
        'application/pdf',
        async () => ({
          ok: false,
          status: 403,
          json: async () => ({}),
          text: async () => 'Forbidden',
        })
      )
    ).rejects.toThrow(/403.*Forbidden/);
  });
});
