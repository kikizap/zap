async function run({ language }) {
  const page = await zap.open('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30&attributesToRetrieve=title,points,num_comments&attributesToHighlight=none')
  // Only the parts that are needed, because the page's text can be cut off.
  const stories = [...page.text.matchAll(/\{[^{}]*"title":\s*"(?:[^"\\]|\\.)*"[^{}]*\}/g)].map(match => { try { return JSON.parse(match[0]) } catch { return undefined } }).filter(story => story?.points)
  if (!stories.length) throw new Error(language === 'ko' ? '글 목록을 읽지 못했어요.' : 'The list could not be read.')
  return stories.sort((a, b) => b.points - a.points).slice(0, 5)
    .map(({ title, points }, i) => `${i + 1}. ${title} (${points}${language === 'ko' ? '점' : ' points'})`).join('\n')
}
