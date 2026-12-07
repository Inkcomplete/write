// Review I1 (step 6): a listing body cut short must never be taken as a whole listing. Chrome's
// DOMParser keeps the ListBucketResult root of a broken body and puts a <parsererror> inside it,
// which jsdom (the unit tests) does not do, so this runs the client's parser in real Chromium.
import { expect, test } from '@playwright/test';
import { parseListingPage } from '../src/storage/s3/s3Client';

const contents = (k: string) => `<Contents><Key>p%2F${k}</Key><LastModified>2026-12-07T10:00:00.000Z</LastModified><ETag>&quot;e-${k}&quot;</ETag><Size>1</Size></Contents>`;
const whole =
  '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
  '<Name>b</Name><Prefix>p%2F</Prefix><MaxKeys>1000</MaxKeys><EncodingType>url</EncodingType><IsTruncated>false</IsTruncated>' +
  `${contents('a.md')}${contents('b.md')}${contents('c.md')}</ListBucketResult>`;

test('a listing cut short is refused in Chromium, after two objects or inside the third', async ({ page }) => {
  await page.goto('about:blank');
  const read = (xml: string) => page.evaluate(parseListingPage, xml);
  expect((await read(whole))?.objects.map((o) => o.key)).toEqual(['p/a.md', 'p/b.md', 'p/c.md']);

  const third = whole.indexOf('<Contents><Key>p%2Fc.md');
  for (const cut of [whole.slice(0, third), whole.slice(0, third + 30), whole.slice(0, whole.length - 5)]) {
    // What Chromium itself makes of it: the root kept, a parsererror inside.
    const shape = await page.evaluate((xml) => {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      return { root: doc.documentElement.localName, errors: doc.getElementsByTagName('parsererror').length };
    }, cut);
    expect(shape.errors).toBeGreaterThan(0);
    expect(await read(cut)).toBeNull();
  }
});
