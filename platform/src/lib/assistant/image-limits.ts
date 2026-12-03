export const MAX_ASSISTANT_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_ASSISTANT_IMAGE_DATA_URL = 32 + 4 * Math.ceil(MAX_ASSISTANT_IMAGE_BYTES / 3);
export const ASSISTANT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
