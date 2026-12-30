const fs = require("node:fs/promises");
const { getText, NSE_ARCHIVES } = require("../../clients/nse.client");
const { toNseDate } = require("../../utils/dateUtils");
const { dataPath, exists, writeText } = require("../../utils/fileUtils");

// Header words that can appear as standalone tokens in the NSE ban file.
const NOT_SYMBOLS = new Set([
  "SYMBOL",
  "SR",
  "NO",
  "SECURITY",
  "SECURITIES",
  "NAME",
]);

// The NSE ban file mixes a header line with rows such as "1,APLAPOLLO".
// Keep only tokens that look like ticker symbols.
function parseBanList(text) {
  const tokens = text
    .split(/\r?\n/)
    .flatMap((line) => line.split(","))
    .map((token) => token.trim().toUpperCase())
    .filter(
      (token) =>
        /^[A-Z0-9][A-Z0-9&-]*$/.test(token) &&
        !/^\d+$/.test(token) &&
        !NOT_SYMBOLS.has(token),
    );

  return [...new Set(tokens)];
}

async function getBanList(date) {
  const cacheFile = dataPath("raw", "nse", "ban_list", `fo_secban_${date}.csv`);
  const url = `${NSE_ARCHIVES}/archives/fo/sec_ban/fo_secban_${toNseDate(date)}.csv`;

  let rawText;

  if (await exists(cacheFile)) {
    rawText = await fs.readFile(cacheFile, "utf8");
  } else {
    try {
      rawText = await getText(url);
    } catch (error) {
      if (error.status === 404) {
        return { date, available: false, symbols: [], rawText: "" };
      }
      throw error;
    }
    if (!/securities in ban/i.test(rawText)) {
      throw new Error(
        `NSE returned something that is not a ban list for ${date}`,
      );
    }
    await writeText(cacheFile, rawText);
  }

  return { date, available: true, symbols: parseBanList(rawText), rawText };
}

module.exports = { getBanList, parseBanList };
