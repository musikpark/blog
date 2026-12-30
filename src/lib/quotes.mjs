// Build/server only: never import this module from a browser script.
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { formatQuote } from './quote-display.mjs';
import { z } from 'astro/zod';

const optionalText = z.string().trim().optional();
export const quoteSchema = z.object({
  original: z.string().trim().min(1),
  translations: z.object({ ko: optionalText }).optional(),
  speaker: optionalText,
  description: optionalText,
  source: z.object({
    type: optionalText,
    title: optionalText,
    location: optionalText,
    url: z.url().refine((url) => /^https?:\/\//i.test(url), 'Use an HTTP(S) URL').optional(),
  }).optional(),
  private: z.boolean().default(false),
});

/** Validate on the build side and explicitly allow only public display fields. */
export function parsePublicQuotes(source) {
  const entries = z.array(quoteSchema).parse(parse(source) ?? []);
  return entries.filter((entry) => !entry.private).map(formatQuote);
}

export function createQuoteData(source, isPublicLink) {
  const quotes = parsePublicQuotes(source);
  if (isPublicLink) {
    for (const quote of quotes) {
      if (quote.source?.url && !isPublicLink(quote.source.url)) delete quote.source;
    }
  }
  const json = JSON.stringify(quotes);
  const version = createHash('sha256').update(json).digest('hex').slice(0, 16);
  return { quotes, json, version };
}
