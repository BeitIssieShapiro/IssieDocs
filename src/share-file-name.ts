// iOS Mail mangles non-ASCII attachment names (e.g. Hebrew page names) and the received
// mail shows its raw MIME/base64 source instead of the image. Shared files get an ASCII name.
export const toShareFileName = (pageName: string) => {
    const ascii = (pageName || '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[_.-]+|[_.-]+$/g, '');
    return /[A-Za-z0-9]/.test(ascii) ? ascii : 'IssieDocs';
};
