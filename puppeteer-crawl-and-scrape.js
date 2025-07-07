const puppeteer = require('puppeteer');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const rootUrl = 'https://www.vultr.com';
const visited = new Set();
let allText = '';
const maxDepth = 3; // You can increase this, but be careful with browser resources

// Create folder for PDFs
const pdfDir = path.join(__dirname, 'pdfs');
if (!fs.existsSync(pdfDir)) fs.mkdirSync(pdfDir);

const disallowedPaths = [
  '/_ajax/', '/_blocks/', '/_snippets/', '/debug/', '/promo/', '/sedaily/',
  '/swedaily/', '/lastweek/', '/screaming/', '/morningbrief/', '/devweek/',
  '/devdiscuss/', '/techforge/', '/codenewbie/', '/techtarget/', '/gitcommit/',
  '/rss/', '/administer.vultr.com/', '/de/', '/cn/', '/jp/', '/es/', '/fr/', '/ja/', '/pt/'
];

function isAllowed(url) {
  try {
    const u = new URL(url);
    if (u.hostname !== new URL(rootUrl).hostname) return false;
    return !disallowedPaths.some(p => u.pathname.startsWith(p));
  } catch {
    return false;
  }
}

function extractCleanText($) {
  $('script, style, noscript, iframe, embed, object, canvas, svg, img, video, audio, form, nav, footer, header, aside').remove();
  $('[class*="hidden"], [class*="invisible"], [class*="sr-only"], [class*="visually-hidden"]').remove();
  $('[style*="display: none"], [style*="visibility: hidden"]').remove();
  let contentSelectors = [
    'main', 'article', 'section', '.content', '.main-content', '.post-content',
    '.entry-content', '.page-content', '.text-content', '.body-content'
  ];
  let text = '';
  for (let selector of contentSelectors) {
    const content = $(selector);
    if (content.length > 0) {
      text = content.text();
      break;
    }
  }
  if (!text.trim()) {
    $('nav, .nav, .navigation, .menu, .sidebar, .widget, .advertisement, .ads, .banner').remove();
    $('.header, .footer, .breadcrumb, .pagination, .social-share, .related-posts').remove();
    text = $('body').text();
  }
  return text
    .replace(/\s+/g, ' ')
    .replace(/\n\s*\n/g, '\n')
    .replace(/[^\w\s\-.,!?;:()[\]{}"'@#$%&*+=<>/\\|~`]/g, '')
    .trim();
}

async function downloadPDF(pdfUrl, referer) {
  const fileName = path.basename(new URL(pdfUrl).pathname);
  const filePath = path.join(pdfDir, fileName);
  if (fs.existsSync(filePath)) return;
  const res = await fetch(pdfUrl, { headers: { Referer: referer, 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`Failed to download PDF: ${pdfUrl}`);
  const fileStream = fs.createWriteStream(filePath);
  await new Promise((resolve, reject) => {
    res.body.pipe(fileStream);
    res.body.on('error', reject);
    fileStream.on('finish', resolve);
  });
  console.log(`Downloaded PDF: ${fileName}`);
}

async function crawlPage(page, url, depth) {
  if (visited.has(url) || depth > maxDepth || !isAllowed(url)) return;
  visited.add(url);
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const html = await page.content();
    const $ = cheerio.load(html);
    const cleanText = extractCleanText($);
    if (cleanText.length > 50) {
      allText += `\n\n### ${url} ###\n\n${cleanText}`;
      console.log(`Scraped: ${url} (${cleanText.length} characters)`);
    } else {
      console.log(`Skipped: ${url} (insufficient content)`);
    }
    // Download PDFs
    const pdfLinks = [];
    $('a[href$=".pdf"]').each((i, el) => {
      let href = $(el).attr('href');
      if (href) {
        try {
          const abs = new URL(href, url).href;
          pdfLinks.push(abs);
        } catch {}
      }
    });
    for (const pdfUrl of pdfLinks) {
      try {
        await downloadPDF(pdfUrl, url);
      } catch (e) {
        console.error(e.message);
      }
    }
    // Find internal links to crawl
    const links = [];
    $('a[href]').each((i, el) => {
      let href = $(el).attr('href');
      if (href) {
        try {
          const abs = new URL(href, url).href;
          if (isAllowed(abs) && !visited.has(abs)) links.push(abs);
        } catch {}
      }
    });
    // Crawl next links (breadth-first)
    for (const link of links) {
      await crawlPage(page, link, depth + 1);
    }
  } catch (e) {
    console.error(`Error processing ${url}: ${e.message}`);
  }
}

(async () => {
  const browser = await puppeteer.launch({ headless: true });
  const page = await browser.newPage();
  await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
  await page.setExtraHTTPHeaders({
    'Accept-Language': 'en-US,en;q=0.9',
  });
  console.log('Starting Puppeteer crawler...');
  await crawlPage(page, rootUrl, 1);
  await browser.close();
  // Save the cleaned text to file
  fs.writeFileSync('vultr_website_content.txt', allText, 'utf8');
  console.log('Content saved to vultr_website_content.txt');
})(); 