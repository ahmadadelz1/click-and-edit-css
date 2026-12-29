import puppeteer from 'puppeteer-core';
// Set CH to a browser's path to use that one. Always a throwaway profile, never your own.
export const launch = (options = {}) => puppeteer.launch({
  ...(process.env.CH ? { executablePath: process.env.CH } : { channel: 'chrome' }), pipe: true, ...options
});
