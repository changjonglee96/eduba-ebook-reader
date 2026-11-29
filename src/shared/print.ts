import type {Settings} from './types';
import type {EditSessionInfo} from './editor';
export const paperSizes=['A4','A5','B5','Letter','Legal'] as const;
export type PaperSize=typeof paperSizes[number];
export interface PdfOptions {paperSize:PaperSize;fontSize:number}
export const paperHeightMm:Record<PaperSize,number>={A4:297,A5:210,B5:250,Letter:279.4,Legal:355.6};
export function normalizePdfOptions(value:unknown,readerFontSize=20):PdfOptions {
  const input=(value&&typeof value==='object'?value:{}) as Partial<PdfOptions>;
  return {paperSize:paperSizes.includes(input.paperSize as PaperSize)?input.paperSize!:'A4',fontSize:Math.max(8,Math.min(36,typeof input.fontSize==='number'&&Number.isFinite(input.fontSize)?input.fontSize:Math.round(readerFontSize*.75)))};
}
export interface PrintJob {title:string;cover?:string;options:PdfOptions;settings:Settings;content:EditSessionInfo}
