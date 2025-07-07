const Crawler = require('simplecrawler');
const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const rootUrl = 'https://www.vultr.com';
const visited = new Set();
let allText = '';

// Create folder for PDFs
const pdfDir = path.join(__dirname, 'pdfs');
if (!fs.existsSync(pdfDir)) fs.mkdirSync(pdfDir);

const crawler = new Crawler(rootUrl);
crawler.maxDepth = 10;
crawler.downloadUnsupported = false;
crawler.interval = 1000; // Increased delay between requests
crawler.maxConcurrency = 1; // Reduce concurrent requests

// More realistic browser headers
crawler.userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// Add custom headers to look more like a real browser
crawler.addFetchCondition((queueItem, referrerQueueItem, callback) => {
  // Add headers to the request
  queueItem.headers = {
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Sec-Ch-Ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
    'User-Agent': crawler.userAgent
  };
  
  const url = new URL(queueItem.url);
  const isSameDomain = url.hostname === new URL(rootUrl).hostname;
  const isAllowed = !disallowedPaths.some(p => url.pathname.startsWith(p));
  
  console.log(`Checking URL: ${url.href} - Domain: ${isSameDomain}, Allowed: ${isAllowed}`);
  
  callback(null, isSameDomain && isAllowed);
});

// Respect disallowed paths
const disallowedPaths = [
  '/_ajax/', '/_blocks/', '/_snippets/', '/debug/', '/promo/', '/sedaily/',
  '/swedaily/', '/lastweek/', '/screaming/', '/morningbrief/', '/devweek/',
  '/devdiscuss/', '/techforge/', '/codenewbie/', '/techtarget/', '/gitcommit/',
  '/rss/', '/administer.vultr.com/', '/de/', '/cn/', '/jp/', '/es/', '/fr/', '/ja/', '/pt/'
];

// Add more event listeners for debugging
crawler.on('queueadd', (queueItem) => {
  console.log(`Added to queue: ${queueItem.url}`);
});

crawler.on('fetchstart', (queueItem) => {
  console.log(`Starting fetch: ${queueItem.url}`);
});

crawler.on('fetch404', (queueItem, response) => {
  console.log(`404 error: ${queueItem.url}`);
});

crawler.on('fetcherror', (queueItem, response) => {
  console.log(`Fetch error: ${queueItem.url} - ${response.statusCode}`);
  console.log(`Response headers:`, response.headers);
});

crawler.on('fetchtimeout', (queueItem) => {
  console.log(`Fetch timeout: ${queueItem.url}`);
});

// Function to clean and extract meaningful text
function extractCleanText($) {
  // Remove script, style, and other non-content elements
  $('script, style, noscript, iframe, embed, object, canvas, svg, img, video, audio, form, nav, footer, header, aside').remove();
  
  // Remove elements with common CSS classes that contain non-content
  $('[class*="hidden"], [class*="invisible"], [class*="sr-only"], [class*="visually-hidden"]').remove();
  $('[style*="display: none"], [style*="visibility: hidden"]').remove();
  
  // Focus on main content areas
  let contentSelectors = [
    'main', 'article', 'section', '.content', '.main-content', '.post-content',
    '.entry-content', '.page-content', '.text-content', '.body-content'
  ];
  
  let text = '';
  
  // Try to find main content first
  for (let selector of contentSelectors) {
    const content = $(selector);
    if (content.length > 0) {
      text = content.text();
      break;
    }
  }
  
  // If no main content found, use body but be more selective
  if (!text.trim()) {
    // Remove navigation, menus, and other non-content elements
    $('nav, .nav, .navigation, .menu, .sidebar, .widget, .advertisement, .ads, .banner').remove();
    $('.header, .footer, .breadcrumb, .pagination, .social-share, .related-posts').remove();
    
    // Get text from remaining body content
    text = $('body').text();
  }
  
  // Clean up the extracted text
  return text
    .replace(/\s+/g, ' ') // Replace multiple whitespace with single space
    .replace(/\n\s*\n/g, '\n') // Remove empty lines
    .replace(/[^\w\s\-.,!?;:()[\]{}"'@#$%&*+=<>/\\|~`]/g, '') // Remove special characters but keep basic punctuation
    .trim();
}

crawler.on('fetchcomplete', async (queueItem, responseBuffer) => {
  const url = queueItem.url;
  if (visited.has(url)) return;
  visited.add(url);

  try {
    const html = responseBuffer.toString();
    const $ = cheerio.load(html);

    // Extract and clean text using the improved function
    const cleanText = extractCleanText($);
    
    // Only add if we have meaningful content (more than 50 characters)
    if (cleanText.length > 50) {
      allText += `\n\n### ${url} ###\n\n${cleanText}`;
      console.log(`Scraped: ${url} (${cleanText.length} characters)`);
    } else {
      console.log(`Skipped: ${url} (insufficient content - ${cleanText.length} characters)`);
    }

    // Find and download PDFs
    $('a[href$=".pdf"]').each((index, element) => {
      const pdfUrl = $(element).attr('href');
      if (pdfUrl) {
        const absoluteUrl = new URL(pdfUrl, url).href;
        const fileName = path.basename(pdfUrl);
        const filePath = path.join(pdfDir, fileName);
        
        // Download PDF if it doesn't exist
        if (!fs.existsSync(filePath)) {
          axios.get(absoluteUrl, { responseType: 'stream' })
            .then(response => {
              const writer = fs.createWriteStream(filePath);
              response.data.pipe(writer);
              console.log(`Downloaded PDF: ${fileName}`);
            })
            .catch(err => {
              console.error(`Failed to download PDF ${fileName}:`, err.message);
            });
        }
      }
    });

  } catch (error) {
    console.error(`Error processing ${url}:`, error.message);
  }
});

crawler.on('complete', () => {
  console.log('\nCrawling completed!');
  console.log(`Total pages scraped: ${visited.size}`);
  console.log(`Total text length: ${allText.length} characters`);
  
  // Save the cleaned text to file
  fs.writeFileSync('vultr_website_content.txt', allText, 'utf8');
  console.log('Content saved to vultr_website_content.txt');
});

// Start the crawler
console.log('Starting crawler...');
console.log(`Root URL: ${rootUrl}`);
crawler.start();
