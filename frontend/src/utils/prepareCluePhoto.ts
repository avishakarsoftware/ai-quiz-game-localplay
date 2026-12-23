// Re-encode pixels before requesting a signed upload. Camera originals can exceed
// the provider limit and may carry location metadata or identifying filenames.
const MAX_UPLOAD = 2 * 1024 * 1024;
const MAX_INPUT = 32 * 1024 * 1024;
const SUPPORTED = /^image\/(jpeg|png|webp|heic|heif)$/i;

export async function prepareCluePhoto(source: File): Promise<File> {
    if (!SUPPORTED.test(source.type) || !source.size || source.size > MAX_INPUT) {
        throw new Error('unsupported_photo');
    }
    const image = new Image();
    const canvas = document.createElement('canvas');
    const url = URL.createObjectURL(source);
    try {
        image.src = url;
        await image.decode();
        const { naturalWidth: width, naturalHeight: height } = image;
        if (!width || !height || width * height > 64_000_000) throw new Error('invalid_dimensions');
        for (const edge of [1920, 1280, 960]) {
            const ratio = Math.min(1, edge / Math.max(width, height));
            canvas.width = Math.max(1, Math.round(width * ratio));
            canvas.height = Math.max(1, Math.round(height * ratio));
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('canvas_unavailable');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
            if (blob?.type === 'image/jpeg' && blob.size && blob.size <= MAX_UPLOAD) {
                return new File([blob], 'clue.jpg', { type: blob.type });
            }
        }
        throw new Error('photo_too_large');
    } finally {
        URL.revokeObjectURL(url);
        canvas.width = canvas.height = 0;
    }
}
