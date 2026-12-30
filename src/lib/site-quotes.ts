import source from '../content/quotes/quotes.yaml?raw';
import { createQuoteData } from './quotes.mjs';
import { getSiteContent, oncePerBuild } from './site-content';

// Hash the edition's actual JSON so cached source links never cross editions.
export const getSiteQuotes = oncePerBuild(async () =>
  createQuoteData(source, (await getSiteContent()).isPublicLink)
);
