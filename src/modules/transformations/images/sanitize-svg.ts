import { AppException } from '@/core/errors/app-exception';
import { XMLParser, XMLBuilder } from 'fast-xml-parser';

const options = {
  ignoreAttributes: false,
  preserveOrder: true,
  processEntities: false,
  attributeNamePrefix: '',
};
const parser = new XMLParser(options);
const builder = new XMLBuilder(options);
const BANNED_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
]);

type SvgNode = Record<string, unknown>;

function clean(nodes: SvgNode[]): SvgNode[] {
  return nodes
    .filter(
      (node) =>
        !Object.keys(node).some((tag) => BANNED_TAGS.has(tag.toLowerCase())),
    )
    .map((node) => {
      const out: SvgNode = {};
      for (const [key, value] of Object.entries(node)) {
        if (key === ':@') {
          out[key] = Object.fromEntries(
            Object.entries(value as Record<string, string>).filter(
              ([name, v]) => {
                const attr = name.toLowerCase();
                if (attr.startsWith('on')) return false;
                if (attr.endsWith('href') && !String(v).startsWith('#'))
                  return false;
                return true;
              },
            ),
          );
        } else {
          out[key] = Array.isArray(value) ? clean(value as SvgNode[]) : value;
        }
      }
      return out;
    });
}

export function sanitizeSvg(text: string): string {
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new AppException('bad_request', 400);
  return builder.build(clean(parser.parse(text)));
}
