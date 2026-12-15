const until = async (predicate, label) => {
  for (let attempt = 0; attempt < 160; attempt++) {
    const result = await predicate();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('Restart check failed: ' + label);
};
const book = (await window.reader.load()).books.find(item => item.format === 'epub');
if (!book || book.settings.theme !== 'dark' || book.settings.mode !== 'scroll' ||
  !book.position.startsWith('epubcfi(/6/4!')) throw Error('Unexpected saved EPUB settings or position: ' + book?.position);
await until(() => document.documentElement.lang === 'en', 'saved UI locale');
(await until(() => document.querySelector('[data-book-cover="' + book.id + '"]'), 'library cover')).click();
await until(() => {
  const stage = document.querySelector('.reading-area.theme-dark .book-stage.mode-scroll');
  if (!stage || document.querySelector('.book-flight')) return false;
  return [...stage.querySelectorAll('iframe')].some(frame => {
    const heading = frame.contentDocument?.getElementById('chapter-1');
    if (!heading) return false;
    const top = frame.getBoundingClientRect().top + heading.getBoundingClientRect().top;
    return top >= -24 && top < innerHeight;
  });
}, 'dark theme and restored chapter position');
(await until(() => document.querySelector('[title="Highlights and Notes"]'), 'notes toolbar')).click();
await until(() => document.querySelector('.notes-panel textarea')?.value === 'A native smoke note', 'restored note');
return 'Restart: locale, dark theme, scroll mode, Chapter 2 position and note restored PASS';
