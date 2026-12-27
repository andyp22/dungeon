import { expect, it } from 'vitest';
import { htmlToText } from './text';

it.each([
  ['plain text', 'I open the door', 'I open the door'],
  ['line breaks and paragraphs', '<p>One</p><p>Two<br>Three</p>', 'One\nTwo\nThree'],
  ['formatting', 'I <em class="x">really</em> mean it', 'I really mean it'],
  ['escaped characters, once', '&lt;b&gt; &amp;amp; &quot;x&quot; &#39;y&#x27; a&nbsp;b', '<b> &amp; "x" \'y\' a b'],
  ['a bare comparison', 'if 3 < 5 then x <3', 'if 3 < 5 then x <3'],
  ['attributes with brackets', '<a title="a > b" href=\'<x>\'>link</a>', 'link'],
  ['comments, scripts and styles', 'a<!-- hidden --><script>evil()</script><style>p{}</style>b', 'ab'],
  ['an unfinished comment or script', 'a<!-- hidden', 'a'],
  ['an unfinished script', 'a<script>evil()', 'a'],
  ['blank lines beyond one', 'a<br><br><br><br>b  ', 'a\n\nb'],
  ['line separators and control characters', 'a\u2028b\u0000\u001b\u0085c\r\nd', 'a\nb\nc\nd'],
  ['an inline roll', 'I hit <a class="inline-roll"><i class="fa-dice"></i>17</a>', 'I hit 17'],
  ['invisible direction marks and tag characters', 'a\u202eb\u{e0041}\u200bc', 'abc'],
  ['half a character', 'a\ud800', 'a\ufffd'],
  ['a code beyond Unicode', '&#x110000;&#99999999999;', '\ufffd\ufffd'],
  ['only markup', '<img src="x"><p> </p>', ''],
])('reads %s', (_case, html, text) => {
  expect(htmlToText(html)).toBe(text);
});

it.each(['<a', '<!--', '<script', '<a"', "<a'\"", '<a "x"', '&', '\n ', '<br>'])('is quick on hostile input: %j', (piece) => {
  const started = performance.now();
  htmlToText(piece.repeat(100_000 / piece.length));
  expect(performance.now() - started).toBeLessThan(1_000);
});
