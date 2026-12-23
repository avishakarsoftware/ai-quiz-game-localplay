import { prepareCluePhoto } from '../prepareCluePhoto';

describe('Photo Clue camera preparation', () => {
    const revoke = vi.fn();
    const drawImage = vi.fn();

    beforeEach(() => {
        vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:fixture'), revokeObjectURL: revoke });
        vi.stubGlobal('Image', class {
            naturalWidth = 3000;
            naturalHeight = 4000;
            decode = vi.fn().mockResolvedValue(undefined);
        });
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
            drawImage, fillRect: vi.fn(),
        } as unknown as CanvasRenderingContext2D);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    it('resizes portrait camera pixels and signs only the smaller re-encoded bytes', async () => {
        const sizes = [2097153, 15000];
        vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => {
            done(new Blob([new Uint8Array(sizes.shift()!)], { type }));
        });
        const photo = await prepareCluePhoto(new File(['original'], 'private.heic', { type: 'image/heic' }));
        expect(drawImage.mock.calls.map(args => args.slice(-2))).toEqual([[1440, 1920], [960, 1280]]);
        expect(photo.name).toBe('clue.jpg');
        expect(photo.size).toBe(15000);
        expect(photo.type).toBe('image/jpeg');
        expect(revoke).toHaveBeenCalledWith('blob:fixture');
    });

    it('never substitutes the original file when encoding fails', async () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(null));
        await expect(prepareCluePhoto(new File(['original'], 'photo.png', { type: 'image/png' }))).rejects.toThrow();
        expect(revoke).toHaveBeenCalledOnce();
    });

    it('rejects empty, excessive or unsupported input before decoding', async () => {
        for (const file of [
            new File([], 'empty.jpg', { type: 'image/jpeg' }),
            new File(['svg'], 'drawing.svg', { type: 'image/svg+xml' }),
            { type: 'image/png', size: 32 * 1024 * 1024 + 1 } as File,
        ]) await expect(prepareCluePhoto(file)).rejects.toThrow('unsupported_photo');
        expect(URL.createObjectURL).not.toHaveBeenCalled();
    });
});
