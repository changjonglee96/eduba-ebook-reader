import {EpubCFI} from 'epubjs';
import type {Annotation, Format} from '../shared/types';
import {annotationTextRange} from './textAnnotations';

/** Present annotations in document order without changing their stored identity. */
export function annotationsInReadingOrder(items:Annotation[], format:Format, root?:HTMLElement|null):Annotation[] {
  const cfi = new EpubCFI();
  const positions = new Map<string, EpubCFI | number | null>(items.map(item => {
    if (format === 'epub' || format === 'mobi') {
      try {
        if (!item.anchor.startsWith('epubcfi(')) return [item.id, null] as const;
        const parsed = new EpubCFI(item.anchor);
        if (!Number.isInteger(parsed.spinePos)) return [item.id, null] as const;
        return [item.id, parsed] as const;
      } catch {
        return [item.id, null] as const;
      }
    }
    const range = root ? annotationTextRange(root, item) : null;
    return [item.id, range?.from ?? item.textAnchor?.offset ?? null] as const;
  }));

  return [...items].sort((a, b) => {
    if (format === 'pdf') {
      const page = Number(a.anchor) - Number(b.anchor);
      if (page) return page;
    }
    const left = positions.get(a.id), right = positions.get(b.id);
    if (left != null && right != null) {
      const order = typeof left === 'number' && typeof right === 'number'
        ? left - right
        : cfi.compare(left as EpubCFI, right as EpubCFI);
      if (order) return order;
    } else if (left != null || right != null) {
      return left != null ? -1 : 1;
    } else if (/^\d+$/.test(a.anchor) && /^\d+$/.test(b.anchor)) {
      const order = Number(a.anchor) - Number(b.anchor);
      if (order) return order;
    }
    return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  });
}
