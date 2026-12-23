import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PhotoClueGame from '../PhotoClueGame';
import { prepareCluePhoto } from '../../utils/prepareCluePhoto';
import { apiFetch } from '../../utils/api';
import type { PhotoClueState } from '../../types';

vi.mock('../../utils/prepareCluePhoto', () => ({
    prepareCluePhoto: vi.fn(async () => new File(['converted'], 'clue.jpg', { type: 'image/jpeg' })),
}));

vi.mock('../../utils/api', () => ({ apiFetch: vi.fn() }));

const state: PhotoClueState = {
    phase: 'PHOTO_WAITING_FOR_PHOTO',
    current_round_index: 0,
    round_count: 3,
    clue_giver_id: 'Alice',
    secret_prompt: { answer: 'Birthday cake' },
};

function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function signedUpload(attachmentToken?: string) {
    return {
        asset: { id: 'img_clue' },
        upload: { url: 'https://media.example.test/upload.php', fields: { token: 'upload-hmac' } },
        ...(attachmentToken ? { attachment_token: attachmentToken } : {}),
    };
}

describe('PhotoClueGame upload attachment', () => {
    afterEach(() => {
        vi.clearAllMocks();
        vi.unstubAllGlobals();
    });

    it('hands the signed attachment token to the socket callback after finalize', async () => {
        const onPhotoReady = vi.fn();
        const uploadFetch = vi.fn().mockResolvedValue(new Response('', { status: 200 }));
        vi.stubGlobal('fetch', uploadFetch);
        vi.mocked(apiFetch)
            .mockResolvedValueOnce(jsonResponse(signedUpload('signed-photo-capability')))
            .mockResolvedValueOnce(jsonResponse({ asset: { id: 'img_clue', status: 'ready', public_url: 'https://media.example.test/photo.webp' } }));
        const { container } = render(<PhotoClueGame state={state} role="player" nickname="Alice" onPhotoReady={onPhotoReady} />);
        fireEvent.change(container.querySelector('input[type="file"]')!, {
            target: { files: [new File(['photo'], 'photo.webp', { type: 'image/webp' })] },
        });

        await waitFor(() => expect(onPhotoReady).toHaveBeenCalledWith('img_clue', 'signed-photo-capability'));
        expect(apiFetch).toHaveBeenNthCalledWith(1, '/media/upload-url', expect.objectContaining({
            body: expect.stringContaining('"purpose":"photo_clue_submission"'),
        }));
        expect(JSON.parse(String(vi.mocked(apiFetch).mock.calls[0][1]?.body))).toMatchObject({
            filename: 'clue.jpg', mime_type: 'image/jpeg', bytes: 9,
        });
        expect(apiFetch).toHaveBeenNthCalledWith(2, '/media/img_clue/finalize', expect.objectContaining({
            body: JSON.stringify({ bytes: 9, alt_text: 'Photo clue' }),
        }));
        expect(uploadFetch).toHaveBeenCalledOnce();
        expect(screen.getByText('Photo submitted')).toBeInTheDocument();
    });

    it('blocks duplicate uploads and drops a late response when the host moves on', async () => {
        const onPhotoReady = vi.fn();
        let release!: (file: File) => void;
        vi.mocked(prepareCluePhoto).mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
        const { container, rerender } = render(<PhotoClueGame state={state} role="player" nickname="Alice" onPhotoReady={onPhotoReady} />);
        const file = new File(['camera'], 'photo.jpg', { type: 'image/jpeg' });
        const input = container.querySelector('input[type=file]')!;
        fireEvent.change(input, { target: { files: [file] } });
        expect(screen.getByRole('button', { name: 'Choose Photo' })).toBeDisabled();
        fireEvent.change(input, { target: { files: [file] } });
        expect(prepareCluePhoto).toHaveBeenCalledOnce();
        rerender(<PhotoClueGame state={{ ...state, current_round_index: 1 }} role="player" nickname="Alice" onPhotoReady={onPhotoReady} />);
        release(file);
        await Promise.resolve();
        expect(apiFetch).not.toHaveBeenCalled();
        expect(onPhotoReady).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Choose Photo' })).toBeEnabled();
    });

    it('rejects a signing response without an attachment token before uploading', async () => {
        const onPhotoReady = vi.fn();
        const uploadFetch = vi.fn();
        vi.stubGlobal('fetch', uploadFetch);
        vi.mocked(apiFetch).mockResolvedValueOnce(jsonResponse(signedUpload()));
        const { container } = render(<PhotoClueGame state={state} role="player" nickname="Alice" onPhotoReady={onPhotoReady} />);
        fireEvent.change(container.querySelector('input[type="file"]')!, {
            target: { files: [new File(['photo'], 'photo.webp', { type: 'image/webp' })] },
        });

        expect(await screen.findByText('Photo upload failed. Try another image.')).toBeInTheDocument();
        expect(uploadFetch).not.toHaveBeenCalled();
        expect(onPhotoReady).not.toHaveBeenCalled();
        expect(apiFetch).toHaveBeenCalledOnce();
    });

    it('does not submit an asset that finalize leaves pending', async () => {
        const onPhotoReady = vi.fn();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 200 })));
        vi.mocked(apiFetch)
            .mockResolvedValueOnce(jsonResponse(signedUpload('signed-photo-capability')))
            .mockResolvedValueOnce(jsonResponse({ asset: { id: 'img_clue', status: 'pending' } }));
        const { container } = render(<PhotoClueGame state={state} role="player" nickname="Alice" onPhotoReady={onPhotoReady} />);
        fireEvent.change(container.querySelector('input[type="file"]')!, {
            target: { files: [new File(['photo'], 'photo.webp', { type: 'image/webp' })] },
        });

        expect(await screen.findByText('Photo upload failed. Try another image.')).toBeInTheDocument();
        expect(onPhotoReady).not.toHaveBeenCalled();
    });
});
