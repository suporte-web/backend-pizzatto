import { posix } from 'node:path';
export function documentoFeriasPublico(pathname: string) {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  const normal = posix.normalize(decoded.replace(/\\/g, '/')).toLowerCase();
  return (
    normal === '/downloads/ferias/documentos' ||
    normal.startsWith('/downloads/ferias/documentos/')
  );
}
