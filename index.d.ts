export type Network = 'solana' | 'ethereum' | 'bitcoin' | 'tron' | 'bnb';
export type Wallets = Partial<Record<Network, string>>;
export interface AurasPayOptions {
  apiKey: string;
  webhookSecret: string;
  wallets: Wallets;
  channelToken?: string;
}
export declare class AurasPayPlugin {
  static init(options: AurasPayOptions): typeof AurasPayPlugin;
}
export declare function availablePairs(wallets: Wallets): string[];
