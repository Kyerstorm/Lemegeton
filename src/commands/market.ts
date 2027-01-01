import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
  type RoleSelectMenuInteraction,
  type ChannelSelectMenuInteraction,
} from "discord.js";
import { COMMAND_METADATA } from "@/helpers/commands/metadata.js";
import type { FeatureCommand } from "@/helpers/commands/command.js";
import type { BotConfig } from "@/helpers/runtime/config.js";
import { EMBED_COLOURS } from "@/helpers/embeds/core.js";
import { emoji } from "@/helpers/emoji.js";
import { MarketDataWorkerBridge } from "@/helpers/integration/market/python-bridge.js";
import { MarketPriceProviders } from "@/helpers/integration/market/providers/prices.js";
import { MarketStatusProviders } from "@/helpers/integration/market/providers/markets.js";
import { MarketMacroProviders } from "@/helpers/integration/market/providers/macro.js";
import { SecEdgarProvider } from "@/helpers/integration/market/providers/sec-edgar.js";
import { MarketChartRendererService } from "@/helpers/integration/market/chart-renderer.js";
import { summarizeIndicators } from "@/helpers/integration/market/indicators.js";
import { MARKET_RANGES } from "@/helpers/integration/market/types.js";
import type {
  MarketCandle,
  MarketExchange,
  MarketIndicatorSummary,
  MarketOpenFilter,
  MarketOverview,
  MarketPriceSource,
  MarketChartRenderer,
  MarketQuote,
  MarketRange,
  MarketRegion,
} from "@/helpers/integration/market/types.js";

type MarketAction = "overview" | "quote" | "chart" | "fundamentals" | "financials" | "news" | "filings" | "economy" | "compare" | "screener";
interface OverviewState { region: MarketRegion; status: MarketOpenFilter; page: number; }

const REGION_CHOICES: Array<{ value: MarketRegion; label: string }> = [
  { value: "all", label: "All regions" },
  { value: "north-america", label: "North America" },
  { value: "europe", label: "Europe" },
  { value: "asia-pacific", label: "Asia-Pacific" },
  { value: "latin-america", label: "Latin America" },
  { value: "africa-middle-east", label: "Africa & Middle East" },
];
const STATUS_CHOICES: Array<{ value: MarketOpenFilter; label: string }> = [
  { value: "all", label: "Open and closed" },
  { value: "open", label: "Open now" },
  { value: "closed", label: "Closed now" },
];
const INDEXES = [
  { symbol: "^GSPC", label: "S&P 500" },
  { symbol: "^IXIC", label: "Nasdaq Composite" },
  { symbol: "^DJI", label: "Dow Jones" },
  { symbol: "^FTSE", label: "FTSE 100" },
  { symbol: "^GDAXI", label: "DAX" },
  { symbol: "^N225", label: "Nikkei 225" },
  { symbol: "^HSI", label: "Hang Seng" },
  { symbol: "^NSEI", label: "NIFTY 50" },
  { symbol: "^AXJO", label: "ASX 200" },
] as const;
const PAGE_SIZE = 8;
const SOURCE_CHOICES: Array<{ value: MarketPriceSource; label: string }> = [
  { value: "auto", label: "Automatic provider fallback" },
  { value: "finnhub", label: "Finnhub" },
  { value: "twelve-data", label: "Twelve Data" },
  { value: "fmp", label: "Financial Modeling Prep" },
  { value: "yahoo", label: "Yahoo Finance2" },
  { value: "yfinance", label: "yfinance worker" },
  { value: "openbb", label: "OpenBB worker" },
];

function compact(value: number | null, digits = 2): string {
  return value === null || !Number.isFinite(value)
    ? "—"
    : new Intl.NumberFormat("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
}
function compactAmount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", {
    notation: "compact", maximumFractionDigits: 2,
  }).format(value);
}
function money(value: number | null, currency: string | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency", currency: currency ?? "USD",
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return compact(value, digits) + (currency ? " " + currency : "");
  }
}
function signed(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return (value > 0 ? "+" : "") + compact(value, digits);
}
function sourceFreshness(quote: MarketQuote): string {
  return quote.freshness === "real-time" ? "Provider reports real-time"
    : quote.freshness === "end-of-day" ? "End-of-day data"
      : quote.freshness === "delayed" ? "Delayed / provider-dependent" : "Freshness not supplied";
}
function marketLocalTime(exchange: MarketExchange): string {
  if (!exchange.timezone) return "Local time unavailable";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: exchange.timezone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date());
  } catch {
    return "Local time unavailable";
  }
}
function exchangeLine(exchange: MarketExchange): string {
  const state = exchange.isOpen ? "OPEN" : "CLOSED";
  const indicator = exchange.isOpen ? emoji.marketOpen : emoji.marketClosed;
  const timer = exchange.isOpen
    ? (exchange.timeToClose && exchange.timeToClose !== "00:00:00" ? " · closes in " + exchange.timeToClose : "")
    : (exchange.timeToOpen && exchange.timeToOpen !== "00:00:00" ? " · opens in " + exchange.timeToOpen : "");
  const session = exchange.session ? " · " + exchange.session.replaceAll("-", " ") : "";
  const holiday = exchange.holiday ? " · " + exchange.holiday.slice(0, 80) : "";
  const hours = exchange.openTime || exchange.closeTime
    ? "\nHours: " + (exchange.openTime ?? "—") + " – " + (exchange.closeTime ?? "—")
    : "";
  const elapsed = exchange.isOpen && exchange.timeAfterOpen && exchange.timeAfterOpen !== "00:00:00"
    ? "\nOpen for " + exchange.timeAfterOpen
    : "";
  return indicator + " **" + exchange.name + "** · " + exchange.country
    + "\n" + state + " · " + exchange.code + session + timer + holiday
    + hours + elapsed
    + "\n" + marketLocalTime(exchange) + (exchange.timezone ? " · " + exchange.timezone : "");
}
function regionLabel(value: MarketRegion): string {
  return REGION_CHOICES.find(item => item.value === value)?.label ?? "All regions";
}
function overviewState(customId: string): OverviewState | null {
  const parts = customId.split(":");
  if (parts.length !== 5 || parts[0] !== "market" || !["page", "refresh"].includes(parts[1] ?? "")) return null;
  const region = parts[2] as MarketRegion;
  const status = parts[3] as MarketOpenFilter;
  const page = Number(parts[4]);
  if (!REGION_CHOICES.some(item => item.value === region)
    || !STATUS_CHOICES.some(item => item.value === status)
    || !Number.isInteger(page) || page < 0 || page > 1000) return null;
  return { region, status, page };
}
function filteredExchanges(overview: MarketOverview, state: OverviewState): MarketExchange[] {
  return overview.exchanges.filter(exchange => state.region === "all" || exchange.region === state.region)
    .filter(exchange => state.status === "all" || (state.status === "open" ? exchange.isOpen : !exchange.isOpen));
}
function safeExternalUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}
function quoteEmbed(quote: MarketQuote): EmbedBuilder {
  const positive = quote.change !== null && quote.change >= 0;
  const embed = new EmbedBuilder()
    .setColor(quote.change === null ? EMBED_COLOURS.neutral : positive ? EMBED_COLOURS.success : EMBED_COLOURS.danger)
    .setTitle((quote.name ? quote.name + " · " : "") + quote.symbol)
    .setDescription("**" + money(quote.price, quote.currency) + "**"
      + " · " + signed(quote.change, 2) + " (" + signed(quote.changePercent, 2) + "%)")
    .addFields(
      { name: "Open", value: money(quote.open, quote.currency), inline: true },
      { name: "High", value: money(quote.high, quote.currency), inline: true },
      { name: "Low", value: money(quote.low, quote.currency), inline: true },
      { name: "Previous close", value: money(quote.previousClose, quote.currency), inline: true },
      { name: "Volume", value: compactAmount(quote.volume), inline: true },
      { name: "Market cap", value: compactAmount(quote.marketCap), inline: true },
      { name: "P/E", value: compact(quote.pe), inline: true },
      { name: "EPS", value: compact(quote.eps), inline: true },
      { name: "Exchange", value: quote.exchange ?? "Not supplied", inline: true },
    )
    .setFooter({ text: quote.source + " · " + sourceFreshness(quote) + (quote.asOf ? " · " + quote.asOf : "") });
  return embed;
}
function indicatorFields(indicators: MarketIndicatorSummary): Array<{ name: string; value: string; inline: boolean }> {
  return [
    { name: "SMA · 20 / 50", value: compact(indicators.sma20) + " / " + compact(indicators.sma50), inline: true },
    { name: "EMA · 20 / 50", value: compact(indicators.ema20) + " / " + compact(indicators.ema50), inline: true },
    { name: "RSI · 14", value: compact(indicators.rsi14), inline: true },
    { name: "MACD", value: compact(indicators.macd) + " · Signal " + compact(indicators.macdSignal), inline: true },
    { name: "Bollinger · 20", value: compact(indicators.bollingerLower) + " / " + compact(indicators.bollingerMiddle) + " / " + compact(indicators.bollingerUpper), inline: true },
    { name: "ATR · 14", value: compact(indicators.atr14), inline: true },
    { name: "ADX · 14", value: compact(indicators.adx14), inline: true },
    { name: "Annualised volatility", value: indicators.annualizedVolatility === null ? "—" : compact(indicators.annualizedVolatility) + "%", inline: true },
    { name: "Period return", value: indicators.returnPercent === null ? "—" : signed(indicators.returnPercent) + "%", inline: true },
  ];
}
function parseSymbols(value: string): string[] {
  const symbols = [...new Set(value.split(/[\s,;]+/).map(item => item.trim().toUpperCase()).filter(Boolean))];
  if (!symbols.length || symbols.length > 10 || symbols.some(symbol => !/^[A-Z0-9.^=_-]{1,24}$/.test(symbol))) {
    throw new Error("Provide between one and ten valid ticker symbols, separated by commas.");
  }
  return symbols;
}
function formatDate(value: string | null): string {
  if (!value) return "Date not supplied";
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC" : value;
}

export class MarketCommand implements FeatureCommand {
  readonly data = new SlashCommandBuilder()
    .setName(COMMAND_METADATA.market.name)
    .setDescription("Global exchange status, stock prices, charts and company information.")
    .addStringOption(option => option.setName("action").setDescription("Market information to view").setRequired(false)
      .addChoices(
        { name: "Global market overview", value: "overview" },
        { name: "Quote", value: "quote" },
        { name: "Chart and indicators", value: "chart" },
        { name: "Company fundamentals", value: "fundamentals" },
        { name: "Financial statements", value: "financials" },
        { name: "Company news", value: "news" },
        { name: "SEC filings", value: "filings" },
        { name: "Economic overview", value: "economy" },
        { name: "Compare symbols", value: "compare" },
        { name: "Symbol list", value: "screener" },
      ))
    .addStringOption(option => option.setName("symbol").setDescription("Ticker symbol, for example AAPL or NESN.SW").setMaxLength(24))
    .addStringOption(option => option.setName("compare_with").setDescription("Up to three additional symbols for Compare, separated by commas").setMaxLength(100))
    .addStringOption(option => option.setName("symbols").setDescription("Up to ten comma-separated symbols for Symbol list").setMaxLength(250))
    .addStringOption(option => option.setName("range").setDescription("Historical period for charts")
      .addChoices(...MARKET_RANGES.map(value => ({ name: value, value }))))
    .addStringOption(option => option.setName("source").setDescription("Preferred data provider")
      .addChoices(...SOURCE_CHOICES))
    .addStringOption(option => option.setName("chart_renderer").setDescription("Static chart renderer")
      .addChoices({ name: "Chart.js candlestick", value: "chartjs" }, { name: "Apache ECharts candlestick", value: "echarts" }, { name: "uPlot", value: "uplot" }, { name: "TradingView Lightweight Charts", value: "tradingview" }));

  private readonly worker: MarketDataWorkerBridge;
  private readonly prices: MarketPriceProviders;
  private readonly markets: MarketStatusProviders;
  private readonly macro: MarketMacroProviders;
  private readonly sec: SecEdgarProvider;
  private readonly charts = new MarketChartRendererService();
  private indexSnapshot: {
    expiresAt: number;
    values: Promise<Array<{ symbol: string; label: string; quote: MarketQuote | null }>>;
  } | null = null;

  constructor(config: BotConfig) {
    this.worker = new MarketDataWorkerBridge(config);
    this.prices = new MarketPriceProviders(config, this.worker);
    this.markets = new MarketStatusProviders(config);
    this.macro = new MarketMacroProviders(config);
    this.sec = new SecEdgarProvider(config);
  }

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({ content: "Market is available inside a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    const action = (interaction.options.getString("action") ?? (interaction.options.getString("symbol") ? "quote" : "overview")) as MarketAction;
    const symbol = interaction.options.getString("symbol")?.trim().toUpperCase() ?? "";
    const source = (interaction.options.getString("source") ?? "auto") as MarketPriceSource;
    const range = (interaction.options.getString("range") ?? "3M") as MarketRange;

    switch (action) {
      case "overview":
        await interaction.reply(await this.overviewPayload({ region: "all", status: "all", page: 0 }));
        return;
      case "quote":
        if (!symbol) {
          await interaction.reply({ content: "Add a ticker symbol to view its quote.", flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply({ embeds: [quoteEmbed(await this.prices.quote(symbol, source))], allowedMentions: { parse: [] } });
        return;
      case "chart":
        if (!symbol) {
          await interaction.reply({ content: "Add a ticker symbol to render its historical chart.", flags: MessageFlags.Ephemeral });
          return;
        }
        await this.chartAndRespond(interaction, symbol, range, source, (interaction.options.getString("chart_renderer") ?? "chartjs") as MarketChartRenderer);
        return;
      case "fundamentals":
        if (!symbol) {
          await interaction.reply({ content: "Add a ticker symbol to view company fundamentals.", flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply(await this.fundamentalsPayload(symbol));
        return;
      case "financials":
        if (!symbol) {
          await interaction.reply({ content: "Add a ticker symbol to view financial statements.", flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply(await this.financialsPayload(symbol));
        return;
      case "news":
        if (!symbol) {
          await interaction.reply({ content: "Add a ticker symbol to view company news.", flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply(await this.newsPayload(symbol));
        return;
      case "filings":
        if (!symbol) {
          await interaction.reply({ content: "Add a ticker symbol to view SEC filings.", flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply(await this.filingsPayload(symbol));
        return;
      case "economy":
        await interaction.reply(await this.economyPayload());
        return;
      case "compare": {
        const additional = interaction.options.getString("compare_with") ?? "";
        let symbols: string[];
        try {
          symbols = parseSymbols([symbol, additional].filter(Boolean).join(","));
        } catch (error) {
          await interaction.reply({ content: error instanceof Error ? error.message : "The comparison symbols are invalid.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (symbols.length < 2 || symbols.length > 4) {
          await interaction.reply({ content: "Compare requires two to four symbols: symbol plus up to three compare_with values.", flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply(await this.comparePayload(
          symbols,
          source,
          range,
        ));
        return;
      }
      case "screener": {
        const rawSymbols = interaction.options.getString("symbols") ?? symbol;
        if (!rawSymbols) {
          await interaction.reply({ content: "Provide a comma-separated list of up to ten symbols.", flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply(await this.symbolListPayload(parseSymbols(rawSymbols), source));
        return;
      }
      default:
        await interaction.reply({ content: "Choose a supported market view.", flags: MessageFlags.Ephemeral });
    }
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith("market:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Market is available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const state = overviewState(interaction.customId);
    if (state) {
      await interaction.update(await this.overviewPayload(state));
      return true;
    }
    if (interaction.customId === "market:refresh") {
      await interaction.update(await this.overviewPayload({ region: "all", status: "all", page: 0 }, true));
      return true;
    }
    if (interaction.customId === "market:back") {
      await interaction.update(await this.overviewPayload({ region: "all", status: "all", page: 0 }));
      return true;
    }
    return false;
  }

  async handleSelect(
    interaction: StringSelectMenuInteraction | RoleSelectMenuInteraction | ChannelSelectMenuInteraction,
  ): Promise<boolean> {
    if (!interaction.isStringSelectMenu() || !interaction.customId.startsWith("market:")) return false;
    if (!interaction.guildId) {
      await interaction.reply({ content: "Market is available inside a server.", flags: MessageFlags.Ephemeral });
      return true;
    }
    const value = interaction.values[0] ?? "";
    const parts = interaction.customId.split(":");
    if (parts[1] === "region-select") {
      const currentRegion = REGION_CHOICES.find(item => item.value === value)?.value;
      if (!currentRegion) {
        await interaction.reply({ content: "That market region is invalid.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const status = STATUS_CHOICES.find(item => item.value === parts[2])?.value ?? "all";
      await interaction.update(await this.overviewPayload({ region: currentRegion, status, page: 0 }));
      return true;
    }
    if (parts[1] === "status-select") {
      const status = STATUS_CHOICES.find(item => item.value === value)?.value;
      if (!status) {
        await interaction.reply({ content: "That market status filter is invalid.", flags: MessageFlags.Ephemeral });
        return true;
      }
      const region = REGION_CHOICES.find(item => item.value === parts[2])?.value ?? "all";
      await interaction.update(await this.overviewPayload({ region, status, page: 0 }));
      return true;
    }
    if (interaction.customId === "market:exchange-select") {
      await interaction.update(await this.exchangePayload(value));
      return true;
    }
    return false;
  }

  private async marketIndexSnapshot(forceRefresh = false): Promise<Array<{ symbol: string; label: string; quote: MarketQuote | null }>> {
    if (!forceRefresh && this.indexSnapshot && this.indexSnapshot.expiresAt > Date.now()) return this.indexSnapshot.values;
    const values = Promise.all(INDEXES.map(async item => {
      try {
        return { ...item, quote: await this.prices.quote(item.symbol, "auto") };
      } catch {
        return { ...item, quote: null };
      }
    }));
    this.indexSnapshot = { expiresAt: Date.now() + 60_000, values };
    return values;
  }

  private async overviewPayload(state: OverviewState, forceRefresh = false) {
    let overview: MarketOverview | null = null;
    let statusError: string | null = null;
    try {
      overview = await this.markets.overview(forceRefresh);
    } catch (error) {
      statusError = error instanceof Error ? error.message : "Market status could not be loaded.";
    }
    const indices = await this.marketIndexSnapshot(forceRefresh);
    const main = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle("Global stock markets")
      .setDescription("Exchange status, index snapshots and trading-session times. Open and closed states are provider-reported.")
      .setFooter({ text: (overview ? "Exchange status · " + overview.source + " · " + formatDate(overview.retrievedAt) : "Exchange status unavailable")
        + " · Index snapshots · " + [...new Set(indices.flatMap(item => item.quote ? [item.quote.source] : []))].join(" + ")
        + (overview?.partial ? " · Partial exchange coverage" : "") });
    if (overview) {
      const byRegion = state.region === "all" ? overview.exchanges : overview.exchanges.filter(item => item.region === state.region);
      const openCount = byRegion.filter(item => item.isOpen).length;
      const closedCount = byRegion.length - openCount;
      main.addFields(
        { name: "Open", value: emoji.marketOpen + " " + openCount.toLocaleString("en-US"), inline: true },
        { name: "Closed", value: emoji.marketClosed + " " + closedCount.toLocaleString("en-US"), inline: true },
        { name: "Showing", value: regionLabel(state.region), inline: true },
      );
    } else {
      main.addFields({ name: "Exchange status", value: "Unavailable · " + (statusError ?? "No provider configured"), inline: false });
    }
    const availableIndexes = indices.filter(item => item.quote);
    if (availableIndexes.length) {
      main.addFields(...availableIndexes.slice(0, 9).map(item => ({
        name: item.label,
        value: money(item.quote!.price, item.quote!.currency) + "\n" + (item.quote!.changePercent === null ? "Change unavailable" : signed(item.quote!.changePercent) + "%"),
        inline: true,
      })));
    }

    const embeds: EmbedBuilder[] = [main];
    let components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
    if (!overview) {
      embeds[0]!.setDescription("The global exchange feed is unavailable. Configure Twelve Data, Finnhub or FMP market-data access, then refresh this view.");
      components = [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("market:refresh").setLabel("Retry").setStyle(ButtonStyle.Secondary),
      )];
      return { embeds, components, allowedMentions: { parse: [] as never[] } };
    }

    const selected = filteredExchanges(overview, state);
    const open = state.status === "closed" ? [] : selected.filter(item => item.isOpen);
    const closed = state.status === "open" ? [] : selected.filter(item => !item.isOpen);
    const openPage = open.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
    const closedPage = closed.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
    if (state.status !== "closed") {
      embeds.push(new EmbedBuilder().setColor(EMBED_COLOURS.success)
        .setTitle("Open now · " + open.length)
        .setDescription(openPage.length ? openPage.map(exchangeLine).join("\n\n") : "No open exchanges in this filter."));
    }
    if (state.status !== "open") {
      embeds.push(new EmbedBuilder().setColor(EMBED_COLOURS.danger)
        .setTitle("Closed now · " + closed.length)
        .setDescription(closedPage.length ? closedPage.map(exchangeLine).join("\n\n") : "No closed exchanges in this filter."));
    }

    const marketOptions = selected.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE).map(exchange => ({
      label: exchange.name.slice(0, 100),
      description: (exchange.country + " · " + (exchange.isOpen ? "Open" : "Closed") + " · " + exchange.code).slice(0, 100),
      value: exchange.code,
    }));
    const regionMenu = new StringSelectMenuBuilder().setCustomId("market:region-select:" + state.status)
      .setPlaceholder("Select a region").addOptions(REGION_CHOICES.map(item => ({
        label: item.label, value: item.value, default: item.value === state.region,
      })));
    const statusMenu = new StringSelectMenuBuilder().setCustomId("market:status-select:" + state.region)
      .setPlaceholder("Filter by market status").addOptions(STATUS_CHOICES.map(item => ({
        label: item.label, value: item.value, default: item.value === state.status,
      })));
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(regionMenu));
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(statusMenu));
    if (marketOptions.length) {
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder().setCustomId("market:exchange-select").setPlaceholder("Inspect an exchange").addOptions(marketOptions),
      ));
    }
    const maxPages = Math.max(
      state.status === "all" ? Math.ceil(open.length / PAGE_SIZE) : 0,
      state.status === "all" ? Math.ceil(closed.length / PAGE_SIZE) : 0,
      state.status === "open" ? Math.ceil(open.length / PAGE_SIZE) : 0,
      state.status === "closed" ? Math.ceil(closed.length / PAGE_SIZE) : 0,
    );
    const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId("market:page:" + state.region + ":" + state.status + ":" + Math.max(0, state.page - 1))
        .setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(state.page <= 0),
      new ButtonBuilder().setCustomId("market:page:" + state.region + ":" + state.status + ":" + Math.min(Math.max(0, maxPages - 1), state.page + 1))
        .setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(state.page + 1 >= maxPages),
      new ButtonBuilder().setCustomId("market:refresh").setLabel("Refresh").setStyle(ButtonStyle.Primary),
    );
    components.push(controls);
    return { embeds, components, allowedMentions: { parse: [] as never[] } };
  }

  private async exchangePayload(code: string) {
    const overview = await this.markets.overview();
    const exchange = overview.exchanges.find(item => item.code === code);
    if (!exchange) return {
      content: "That exchange is no longer in the latest market-state response. Refresh the overview.",
      embeds: [],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("market:back").setLabel("Back to markets").setStyle(ButtonStyle.Secondary),
      )],
    };
    const embed = new EmbedBuilder()
      .setColor(exchange.isOpen ? EMBED_COLOURS.success : EMBED_COLOURS.danger)
      .setTitle(exchange.name)
      .setDescription(exchangeLine(exchange))
      .addFields(
        { name: "Country", value: exchange.country, inline: true },
        { name: "MIC", value: exchange.code, inline: true },
        { name: "Region", value: regionLabel(exchange.region), inline: true },
        { name: "Time zone", value: exchange.timezone ?? "Not supplied", inline: true },
        { name: "Status source", value: exchange.source, inline: true },
        { name: "Status retrieved", value: formatDate(overview.retrievedAt), inline: false },
      );
    return {
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("market:back").setLabel("Back to markets").setStyle(ButtonStyle.Secondary),
      )],
      allowedMentions: { parse: [] as never[] },
    };
  }

  private async chartAndRespond(
    interaction: ChatInputCommandInteraction,
    symbol: string,
    range: MarketRange,
    source: MarketPriceSource,
    renderer: MarketChartRenderer,
  ): Promise<void> {
    const [quote, candles] = await Promise.all([
      this.prices.quote(symbol, source).catch(() => null),
      this.prices.history(symbol, range, source),
    ]);
    const indicators = summarizeIndicators(candles);
    const charts = await this.charts.render({ symbol, range, candles, renderer });
    const embed = quote ? quoteEmbed(quote) : new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle(symbol + " · " + range);
    embed.setDescription((embed.data.description ?? "") + "\n\nHistorical candlesticks · " + candles.length + " points"
      + "\nTechnical indicators are descriptive calculations, not trade signals."
      + (renderer === "tradingview" ? "\nChart renderer: [TradingView Lightweight Charts™](https://www.tradingview.com/)." : ""))
      .addFields(...indicatorFields(indicators))
      .setImage("attachment://" + charts[0]!.filename)
      .setFooter({ text: (quote?.source ?? "Historical provider") + " · " + range + " · " + renderer });
    const animated = new EmbedBuilder()
      .setColor(EMBED_COLOURS.primary)
      .setTitle(symbol + " · Animated price progression")
      .setDescription("A frame-by-frame view of the same historical data.")
      .setImage("attachment://" + charts[1]!.filename);
    await interaction.reply({
      embeds: [embed, animated],
      files: charts.map(chart => new AttachmentBuilder(chart.buffer, { name: chart.filename })),
      allowedMentions: { parse: [] },
    });
  }

  private async fundamentalsPayload(symbol: string) {
    const [profile, fundamentals, quote] = await Promise.all([
      this.prices.profile(symbol),
      this.prices.fundamentals(symbol).catch(() => null),
      this.prices.quote(symbol).catch(() => null),
    ]);
    const embed = quote ? quoteEmbed(quote) : new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle(symbol + " · Fundamentals");
    if (profile) {
      embed.addFields(
        { name: "Company", value: profile.name ?? symbol, inline: true },
        { name: "Sector", value: profile.sector ?? "Not supplied", inline: true },
        { name: "Industry", value: profile.industry ?? "Not supplied", inline: true },
        { name: "Country", value: profile.country ?? "Not supplied", inline: true },
        { name: "Market cap", value: compactAmount(profile.marketCap), inline: true },
        { name: "Shares outstanding", value: compactAmount(profile.sharesOutstanding), inline: true },
        { name: "Website", value: profile.website && safeExternalUrl(profile.website) ? profile.website : "Not supplied", inline: false },
      );
    }
    if (fundamentals) {
      embed.addFields(
        { name: "P/E · TTM", value: compact(fundamentals.pe), inline: true },
        { name: "Forward P/E", value: compact(fundamentals.forwardPe), inline: true },
        { name: "Price / Book", value: compact(fundamentals.priceToBook), inline: true },
        { name: "Price / Sales", value: compact(fundamentals.priceToSales), inline: true },
        { name: "EPS · TTM", value: compact(fundamentals.eps), inline: true },
        { name: "Dividend yield", value: fundamentals.dividendYield === null ? "—" : compact(fundamentals.dividendYield * 100) + "%", inline: true },
        { name: "Beta", value: compact(fundamentals.beta), inline: true },
        { name: "Book value / share", value: compact(fundamentals.bookValue), inline: true },
        { name: "Revenue / share", value: compact(fundamentals.revenuePerShare), inline: true },
      );
    }
    embed.setFooter({ text: "Sources · " + [profile?.source, fundamentals?.source, quote?.source].filter(Boolean).join(" · ") || "No provider fields returned" });
    return { embeds: [embed], allowedMentions: { parse: [] as never[] } };
  }

  private async financialsPayload(symbol: string) {
    let records = await this.prices.financials(symbol).catch(() => []);
    let provider = "Financial Modeling Prep";
    if (!records.length) {
      records = await this.sec.financials(symbol).catch(() => []);
      provider = "SEC EDGAR";
    }
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle(symbol + " · Financial statements")
      .setDescription(records.length
        ? "Provider-reported annual or quarterly statements. Periods are not mixed with estimates."
        : "No statements were returned. Configure FMP access or a monitored SEC_CONTACT_EMAIL.");
    for (const record of records.slice(0, 5)) {
      embed.addFields({
        name: record.date + (record.period ? " · " + record.period : ""),
        value: [
          "Revenue " + compactAmount(record.revenue),
          "Net income " + compactAmount(record.netIncome),
          "Total assets " + compactAmount(record.totalAssets),
          "Operating cash flow " + compactAmount(record.operatingCashFlow),
        ].join(" · "),
        inline: false,
      });
    }
    embed.setFooter({ text: provider + " · Reported statement values" });
    return { embeds: [embed], allowedMentions: { parse: [] as never[] } };
  }

  private async newsPayload(symbol: string) {
    const news = await this.prices.news(symbol);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle(symbol + " · Company news")
      .setDescription(news.length ? "Recent provider headlines. Open the source for full reporting." : "No recent headlines were returned by the configured news providers.");
    for (const item of news.slice(0, 8)) {
      const url = safeExternalUrl(item.url);
      if (!url) continue;
      embed.addFields({
        name: item.headline.slice(0, 256),
        value: (item.summary ? item.summary.slice(0, 500) + "\n" : "")
          + (item.source ? item.source + " · " : "") + formatDate(item.publishedAt)
          + "\n[Open source](" + url + ")",
        inline: false,
      });
    }
    embed.setFooter({ text: "Finnhub · Financial Modeling Prep" });
    return { embeds: [embed], allowedMentions: { parse: [] as never[] } };
  }

  private async filingsPayload(symbol: string) {
    const filings = await this.sec.filings(symbol).catch(() => []);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle(symbol + " · SEC filings")
      .setDescription(filings.length
        ? "Recent SEC company filings. Only the listed filing types are shown."
        : "No supported filing records were returned. SEC EDGAR requires a monitored SEC_CONTACT_EMAIL.");
    for (const filing of filings.slice(0, 8)) {
      embed.addFields({
        name: filing.form + " · " + filing.filingDate,
        value: (filing.reportDate ? "Report date " + filing.reportDate + "\n" : "")
          + "[Open SEC filing](" + filing.url + ")",
        inline: false,
      });
    }
    embed.setFooter({ text: "SEC EDGAR · Official filings" });
    return { embeds: [embed], allowedMentions: { parse: [] as never[] } };
  }

  private async economyPayload() {
    const series = await this.macro.overview();
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Economic indicators")
      .setDescription("Latest observations returned by the source APIs. Reporting frequencies differ; these are not live market quotes.");
    for (const item of series) {
      const latest = item.observations.at(-1);
      const previous = item.observations.at(-2);
      embed.addFields({
        name: item.name,
        value: (latest ? compact(latest.value, 3) + (item.unit ? " " + item.unit : "") + " · " + latest.date : "No observations")
          + (previous ? "\nPrevious · " + compact(previous.value, 3) + " · " + previous.date : "")
          + "\n" + item.source,
        inline: true,
      });
    }
    if (!series.length) embed.setDescription("No economic series were returned. Configure FRED access for U.S. series; ECB and World Bank series do not require API credentials.");
    embed.setFooter({ text: "FRED · European Central Bank · World Bank" });
    return { embeds: [embed], allowedMentions: { parse: [] as never[] } };
  }

  private async comparePayload(symbols: string[], source: MarketPriceSource, range: MarketRange) {
    const [quotes, histories] = await Promise.all([
      Promise.all(symbols.map(async symbol => {
        try {
          return await this.prices.quote(symbol, source);
        } catch {
          return null;
        }
      })),
      Promise.all(symbols.map(async symbol => {
        try {
          return await this.prices.history(symbol, range, source);
        } catch {
          return [];
        }
      })),
    ]);
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Market performance comparison")
      .setDescription("Each chart series starts at 0% for its first available observation. Quote fields are provider-reported; this view does not rank companies or estimate future performance.");
    const performanceSeries: Array<{ symbol: string; candles: readonly MarketCandle[] }> = [];
    for (let index = 0; index < symbols.length; index += 1) {
      const symbol = symbols[index]!;
      const quote = quotes[index];
      const candles = histories[index] ?? [];
      const periodReturn = candles.length > 1 && candles[0]!.close > 0
        ? (candles.at(-1)!.close / candles[0]!.close - 1) * 100
        : null;
      if (candles.length > 1) performanceSeries.push({ symbol, candles });
      embed.addFields({
        name: symbol,
        value: quote
          ? money(quote.price, quote.currency) + " · " + signed(quote.changePercent) + "% daily"
            + "\nPeriod " + (periodReturn === null ? "—" : signed(periodReturn) + "%")
            + "\nMarket cap " + compactAmount(quote.marketCap)
            + " · P/E " + compact(quote.pe)
            + "\n" + quote.source
          : "Quote unavailable" + (periodReturn === null ? "" : "\nPeriod " + signed(periodReturn) + "%"),
        inline: true,
      });
    }
    const files: AttachmentBuilder[] = [];
    if (performanceSeries.length > 1) {
      const chart = await this.charts.renderPerformanceComparison(range, performanceSeries);
      files.push(new AttachmentBuilder(chart, { name: "market-comparison.png" }));
      embed.setImage("attachment://market-comparison.png");
    } else {
      embed.addFields({ name: "Performance chart", value: "At least two symbols need historical data from the selected providers.", inline: false });
    }
    embed.setFooter({ text: "Sources · " + [...new Set(quotes.flatMap(quote => quote ? [quote.source] : []))].join(" · ") });
    return { embeds: [embed], ...(files.length ? { files } : {}), allowedMentions: { parse: [] as never[] } };
  }

  private async symbolListPayload(symbols: string[], source: MarketPriceSource) {
    const quotes = await Promise.all(symbols.map(async symbol => {
      try {
        return { quote: await this.prices.quote(symbol, source), error: null };
      } catch (error) {
        return { quote: null, error: error instanceof Error ? error.message : "Unavailable" };
      }
    }));
    const embed = new EmbedBuilder().setColor(EMBED_COLOURS.primary).setTitle("Symbol list")
      .setDescription("Quotes for the symbols supplied. Results remain in input order; no ranking or trade recommendation is generated.");
    quotes.forEach((result, index) => {
      const quote = result.quote;
      embed.addFields({
        name: quote ? quote.symbol : symbols[index]!,
        value: quote
          ? money(quote.price, quote.currency) + " · " + signed(quote.changePercent) + "% · " + quote.source
          : "Unavailable · " + (result.error ?? "No quote returned"),
        inline: false,
      });
    });
    return { embeds: [embed], allowedMentions: { parse: [] as never[] } };
  }
}
