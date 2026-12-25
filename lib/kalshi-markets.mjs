// The Kalshi series HiveTrade's bot API accepts, copied from the public list at
// https://app.hivetrade.com/docs/run-a-bot/kalshi ("Markets the bot API accepts") on
// 2026-10-25. The API decides: HiveTrade reviews and changes this list over time,
// and a ticker it refuses is rejected before any order is placed. A series is
// matched exactly (KXNFLGAME admits KXNFLGAME-..., not KXNFLGAMETD-...).
// This list says what the integration can execute, not what to trade.
import { jsonRequest } from './protocol.mjs';
import { MarketClosed, SafeError } from './errors.mjs';
export const KALSHI_BOT_SERIES = Object.freeze({
  'Crypto, 15-minute up/down': ['KXBTC15M', 'KXETH15M', 'KXSOL15M'],
  'Nasdaq-100, daily up/down': ['KXNASDAQDUD'],
  'Esports match winners': ['KXCS2GAME', 'KXLOLGAME', 'KXVALORANTGAME', 'KXDOTA2GAME', 'KXR6GAME', 'KXCODGAME', 'KXOWGAME', 'KXRLGAME'],
  'Soccer match results': ['KXEPLGAME', 'KXLALIGAGAME', 'KXSERIEAGAME', 'KXBUNDESLIGAGAME', 'KXLIGUE1GAME', 'KXUCLGAME', 'KXUELGAME', 'KXUECLGAME', 'KXEREDIVISIEGAME', 'KXLIGAPORTUGALGAME', 'KXEFLCHAMPIONSHIPGAME', 'KXSCOTTISHPREMGAME', 'KXBELGIANPLGAME', 'KXSUPERLIGGAME', 'KXCOPADELREYGAME', 'KXMLSGAME', 'KXLIGAMXGAME', 'KXARGPREMDIVGAME', 'KXDIMAYORGAME', 'KXCONMEBOLLIBGAME', 'KXCONMEBOLSUDGAME', 'KXSAUDIPLGAME', 'KXJLEAGUEGAME', 'KXFIFAWGAME'],
  'Other sports game, match and fight winners': ['KXNFLGAME', 'KXNCAAFGAME', 'KXCFLGAME', 'KXNBAGAME', 'KXWNBAGAME', 'KXEUROLEAGUEGAME', 'KXNBLGAME', 'KXNHLGAME', 'KXKHLGAME', 'KXMLBGAME', 'KXKBOGAME', 'KXNPBGAME', 'KXATPMATCH', 'KXWTAMATCH', 'KXATPCHALLENGERMATCH', 'KXWTACHALLENGERMATCH', 'KXUFCFIGHT', 'KXODIMATCH', 'KXT20MATCH', 'KXTESTMATCH'],
  'Elections and political events': ['KXHOUSERACE', 'KXSTATELEG', 'KXCAELECTION', 'KXSTATEBALLOTMEASURE', 'KXCAATTORNEYGENERAL', 'KXGOVAK', 'KXMISENATE', 'KXAKSENATE', 'KXIASENATE', 'KXMIDTERMHAPPEN', 'KXCHICAGOMAYOR', 'KXTORONTOMAYOR', 'KXVANCOUVERMAYOR', 'KXTAIPEIMAYOR', 'KXISRAELPM', 'KXBRPRES', 'KXFRENCHPRES', 'KXSPANISHPM', 'KXNEXTROMANIAPM', 'KXPRESNOMD', 'KXPRESNOMR', 'KXVPRESNOMD', 'KXVPRESNOMR', 'KXPRESPERSON', 'KXNOBELPEACE', 'KXUSAIRANAGREEMENT', 'KXIMPEACH', 'KXBILLS', 'KXELECTIONBILL', 'KXSCOTUSCASE', 'KXKASHOUT', 'KXALITOOUT', 'KXTRUMPADMINLEAVE', 'KXCABOUT', 'KXNEXTPRESSEC'],
  'Economics: central-bank decisions, inflation, jobs, growth': ['KXFEDDECISION', 'KXFED', 'KXRATEHIKE', 'KXCBDECISIONEU', 'KXCBDECISIONENGLAND', 'KXCBDECISIONCANADA', 'KXCBDECISIONJAPAN', 'KXCPI', 'KXCPIYOY', 'KXCPICORE', 'KXCPICOREYOY', 'KXPCECORE', 'KXU3', 'KXPAYROLLS', 'KXGDP', 'KXRECSSNBER', 'KXMORTGAGERATE'],
  'Entertainment awards and rankings': ['KXOSCARPIC', 'KXOSCARDIR', 'KXOSCARACTO', 'KXOSCARACTR', 'KXOSCARSUPACTO', 'KXOSCARSUPACTR', 'KXOSCARNOMPIC', 'KXCRITICSPIC', 'KXCRITICSDIR', 'KXCRITICSACTO', 'KXCRITICSACTR', 'KXCRITICSCHOICENOM', 'KXGGNOM', 'KXGRAMAOTY', 'KXGRAMBNA', 'KXGRAMMYNOMAOTY', 'KXGAMEAWARDS', 'KXTIME', 'KXSEXYMAN', 'KXDANCINGWITHTHESTARS', 'KXSUPERBOWLHEADLINE', 'KXBOND', 'KXTOPSONG', 'KXNETFLIXRANKMOVIE', 'KXNETFLIXRANKSHOW'],
  'Weather, daily US-city highs': ['KXHIGHNY', 'KXHIGHCHI', 'KXHIGHLAX', 'KXHIGHMIA', 'KXHIGHAUS', 'KXHIGHDEN', 'KXHIGHPHIL', 'KXHIGHTATL', 'KXHIGHTBOS', 'KXHIGHTDAL', 'KXHIGHTDC', 'KXHIGHTHOU', 'KXHIGHTLV', 'KXHIGHTMIN', 'KXHIGHTOKC', 'KXHIGHTPHX', 'KXHIGHTSATX', 'KXHIGHTSEA', 'KXHIGHTSFO'],
  'Weather, daily US-city lows': ['KXLOWTNYC', 'KXLOWTCHI', 'KXLOWTLAX', 'KXLOWTMIA', 'KXLOWTAUS', 'KXLOWTDEN', 'KXLOWTPHIL', 'KXLOWTATL', 'KXLOWTBOS', 'KXLOWTDAL', 'KXLOWTDC', 'KXLOWTLV', 'KXLOWTMIN', 'KXLOWTNOLA', 'KXLOWTOKC', 'KXLOWTPHX', 'KXLOWTSATX', 'KXLOWTSEA', 'KXLOWTSFO'],
  'Weather, daily rain': ['KXRAIN'],
  'Economics, weekly TSA checkpoint screenings': ['KXTSAW'],
  'Commodities, daily settle (gold, silver, natural gas, Brent, copper)': ['KXGOLDD', 'KXSILVERD', 'KXNATGASD', 'KXBRENTD', 'KXCOPPERD'],
  'Mention markets': ['KXTRUMPMENTION', 'KXTRUMPMENTIONB', 'KXTRUMPSAY', 'KXTRUMPSAYMONTH', 'KXTRUMPSAYCOMPANY', 'KXTRUMPSAYCOUNTRY', 'KXTRUMPSAYNICKNAME', 'KXVANCEMENTION', 'KXSECPRESSMENTION', 'KXFEDMENTION', 'KXDEBATEMENTION', 'KXBURNHAMMENTION'],
});
const ALL_SERIES = Object.values(KALSHI_BOT_SERIES).flat();
const TICKER = /^[A-Z0-9]+-[A-Z0-9.-]+$/;
export const isSupportedKalshiSeries = series => ALL_SERIES.includes(series);
export function kalshiSeriesOf(ticker) {
  if (typeof ticker !== 'string' || !TICKER.test(ticker)) return null;
  return ALL_SERIES.find(series => ticker.startsWith(`${series}-`)) ?? null;
}
export const isSupportedKalshiTicker = ticker => kalshiSeriesOf(ticker) !== null;

// KALSHI_SERIES mode: the market of that series that is open right now. A
// mechanical lookup that never reads prices. It picks a market only when
// exactly one is open (as with the 15-minute series); when several are open
// at once, the person must choose one, so it lists them and stops.
export function pickOpenMarket(markets, series, now = Date.now()) {
  if (!Array.isArray(markets)) throw new Error('Unexpected Kalshi market list');
  const open = markets.filter(m => typeof m?.ticker === 'string' && m.ticker.startsWith(`${series}-`)
    && m.status === 'active' && Date.parse(m.close_time) > now
    && (!m.open_time || Date.parse(m.open_time) <= now));
  if (open.length === 1) return { ticker: open[0].ticker };
  return { ticker: null, open: open.map(m => m.ticker) };
}

const KALSHI_LIST = 'See the list at https://app.hivetrade.com/docs/run-a-bot/kalshi.';
// The public Kalshi API address HiveTrade gives its bots.
export async function kalshiApiBase(api, request = jsonRequest) {
  const { kalshiApiBase: raw } = await request(`${api}/api/bot/builder-config`);
  const base = new URL(raw);
  if (base.protocol !== 'https:' || !['api.elections.kalshi.com', 'external-api.kalshi.com'].includes(base.hostname) || base.username || base.password) throw new Error('Unexpected Kalshi API base');
  return base.href.replace(/\/$/, '');
}
// One open market and its prices (public read, no account). `label` names the
// market in error messages.
export async function readKalshiMarket(ticker, { base, request = jsonRequest, label = `"${ticker}"` }) {
  if (!isSupportedKalshiTicker(ticker)) throw new SafeError(`${label} must be an exact ticker in a series HiveTrade's bot API accepts. ${KALSHI_LIST}`);
  let m;
  try { ({ market: m } = await request(`${base}/markets/${encodeURIComponent(ticker)}`)); }
  catch (error) { if (/HTTP 404/.test(String(error?.message))) throw new SafeError(`Kalshi has no market with the ticker in ${label}. Check it for typos.`); throw error; }
  const closes = Date.parse(m?.close_time);
  if (m?.ticker === ticker && (m.status !== 'active' || !(closes > Date.now()))) {
    throw new MarketClosed(`The market in ${label} has closed${Number.isFinite(closes) ? ` (it closed at ${new Date(closes).toISOString()})` : ''}.`);
  }
  if (!m || m.ticker !== ticker || !Number.isFinite(closes)) throw new SafeError('Kalshi returned an unexpected answer for this ticker.');
  return { id: ticker, ticker, question: m.title,
    yesAsk: m.yes_ask_dollars != null ? Number(m.yes_ask_dollars) : Number(m.yes_ask) / 100,
    noAsk: m.no_ask_dollars != null ? Number(m.no_ask_dollars) : Number(m.no_ask) / 100 };
}
