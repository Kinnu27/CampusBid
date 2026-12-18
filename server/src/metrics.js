import client from 'prom-client';

export const register = new client.Registry();
client.collectDefaultMetrics({ register });

export const bidsPlaced = new client.Counter({ name: 'campusbid_bids_total', help: 'Accepted bids', registers: [register] });
export const bidsRejected = new client.Counter({ name: 'campusbid_bids_rejected_total', help: 'Rejected bids', labelNames: ['reason'], registers: [register] });
export const auctionsClosed = new client.Counter({ name: 'campusbid_auctions_closed_total', help: 'Closed auctions', registers: [register] });
export const activeAuctions = new client.Gauge({ name: 'campusbid_active_auctions', help: 'Active auctions', registers: [register] });
export const bidLatency = new client.Histogram({
  name: 'campusbid_bid_duration_seconds', help: 'Bid transaction latency',
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1], registers: [register],
});
