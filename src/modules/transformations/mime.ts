import type { TextFormat } from '@/modules/transformations/text/text-formats';

export const IMAGE_OUTPUT_FORMATS = ['png', 'jpeg'] as const;
export type ImageOutputFormat = (typeof IMAGE_OUTPUT_FORMATS)[number];

export const RESULT_MIME: Record<TextFormat | ImageOutputFormat, string> = {
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
  yaml: 'application/yaml',
  png: 'image/png',
  jpeg: 'image/jpeg',
};

export function mimeFor(format: string): string {
  return (
    (RESULT_MIME as Record<string, string | undefined>)[format] ??
    'application/octet-stream'
  );
}
