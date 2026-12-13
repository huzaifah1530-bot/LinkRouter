// Minimal typings for the WebExtension APIs LinkRouter uses in Safari.

declare namespace browser {
  namespace runtime {
    interface MessageSender {
      tab?: tabs.Tab;
      frameId?: number;
      url?: string;
    }
    function sendMessage<T = unknown>(message: unknown): Promise<T>;
    function sendNativeMessage<T = unknown>(application: string, message: unknown): Promise<T>;
    function getURL(path: string): string;
    const onMessage: {
      addListener(
        callback: (message: any, sender: MessageSender, sendResponse: (response?: unknown) => void) => boolean | void | Promise<unknown>,
      ): void;
    };
    const onStartup: { addListener(callback: () => void): void };
    const onInstalled: { addListener(callback: () => void): void };
  }
  namespace tabs {
    interface Tab {
      id?: number;
      url?: string;
      active: boolean;
      windowId: number;
    }
    function query(query: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function remove(tabId: number): Promise<void>;
    function sendMessage<T = unknown>(tabId: number, message: unknown): Promise<T>;
    function create(props: { url: string }): Promise<Tab>;
    const onRemoved: { addListener(callback: (tabId: number) => void): void };
  }
  namespace storage {
    interface StorageArea {
      get(keys?: string | string[] | null): Promise<Record<string, any>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    const local: StorageArea;
    const session: StorageArea | undefined;
  }
}
