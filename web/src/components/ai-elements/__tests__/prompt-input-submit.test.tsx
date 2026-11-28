/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { PromptInput, PromptInputTextarea } from '../prompt-input'

afterEach(() => vi.unstubAllGlobals())

it('releases attachments that are still selected when the form unmounts', async () => {
  const url = 'blob:http://localhost/unsent.txt'
  const revoke = vi.fn()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => url
      static revokeObjectURL = revoke
    }
  )

  const user = userEvent.setup()
  const { unmount } = render(
    <PromptInput onSubmit={vi.fn()}>
      <PromptInputTextarea />
    </PromptInput>
  )
  await user.upload(
    screen.getByLabelText('Upload files'),
    new File(['unsent'], 'unsent.txt', { type: 'text/plain' })
  )
  expect(revoke).not.toHaveBeenCalled()
  unmount()
  expect(revoke).toHaveBeenCalledExactlyOnceWith(url)
})

it('submits files selected one at a time and releases each URL afterwards', async () => {
  const blobs = new Map<string, Blob>()
  const revoke = vi.fn((url: string) => blobs.delete(url))
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL(file: File) {
        const url = `blob:http://localhost/${file.name}`
        blobs.set(url, file)
        return url
      }

      static revokeObjectURL = revoke
    }
  )
  vi.stubGlobal('fetch', async (url: string) => {
    const blob = blobs.get(url)
    if (!blob) throw new TypeError('The attachment URL is unavailable')
    return { ok: true, blob: async () => blob }
  })

  const user = userEvent.setup()
  const onSubmit = vi.fn()
  render(
    <PromptInput multiple onSubmit={onSubmit}>
      <PromptInputTextarea />
      <button type='submit'>Send</button>
    </PromptInput>
  )
  const picker = screen.getByLabelText('Upload files') as HTMLInputElement
  await user.type(screen.getByRole('textbox'), 'Please summarize these files')
  await user.upload(
    picker,
    new File(['first'], 'first.txt', { type: 'text/plain' })
  )
  await user.upload(
    picker,
    new File(['second'], 'second.txt', { type: 'text/plain' })
  )

  expect(revoke).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Send' }))

  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      {
        text: 'Please summarize these files',
        files: [
          expect.objectContaining({
            filename: 'first.txt',
            url: 'data:text/plain;base64,Zmlyc3Q=',
          }),
          expect.objectContaining({
            filename: 'second.txt',
            url: 'data:text/plain;base64,c2Vjb25k',
          }),
        ],
      },
      expect.anything()
    )
  )
  expect(blobs.size).toBe(0)
  expect(screen.getByRole('textbox')).toHaveValue('')
})

it('preserves the draft and lets the user retry a file read failure', async () => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:http://localhost/retry.txt'
      static revokeObjectURL = vi.fn()
    }
  )
  const fetchFile = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Temporary file read failure'))
    .mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['retry'], { type: 'text/plain' }),
    })
  vi.stubGlobal('fetch', fetchFile)
  const onSubmit = vi.fn()
  const onError = vi.fn()
  const user = userEvent.setup()
  render(
    <PromptInput onError={onError} onSubmit={onSubmit}>
      <PromptInputTextarea />
      <button type='submit'>Send</button>
    </PromptInput>
  )

  await user.type(screen.getByRole('textbox'), 'Keep this draft')
  await user.upload(
    screen.getByLabelText('Upload files'),
    new File(['retry'], 'retry.txt', { type: 'text/plain' })
  )
  const send = screen.getByRole('button', { name: 'Send' })
  await user.click(send)

  await waitFor(() =>
    expect(onError).toHaveBeenCalledExactlyOnceWith({
      code: 'file_read',
      message: 'The file could not be opened',
    })
  )
  expect(onSubmit).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox')).toHaveValue('Keep this draft')

  await user.click(send)
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      {
        text: 'Keep this draft',
        files: [expect.objectContaining({ filename: 'retry.txt' })],
      },
      expect.anything()
    )
  )
  expect(screen.getByRole('textbox')).toHaveValue('')
})
