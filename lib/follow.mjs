// Theo dõi chuỗi từ xa và tự kiểm tra từng chữ ký, không tin dữ liệu máy chủ trả về.
import { Chain } from './core.mjs';

export class Follower {
  /** fetchBlocks(from) trả về tối đa 500 khối kể từ độ cao from. */
  constructor(cfg, fetchBlocks) { this.cfg = cfg; this.fetch = fetchBlocks; this.chain = new Chain(cfg); }
  async #extend(chain) {
    for (;;) {
      const list = await this.fetch(chain.head.height);
      if (list[0]?.hash !== chain.head.hash) return false;  // chuỗi bên kia đã rẽ nhánh hoặc ngắn hơn
      for (const b of list.slice(1)) chain.push(b);
      if (list.length < 500) return true;
    }
  }
  async sync() {
    if (await this.#extend(this.chain)) return;
    const fresh = new Chain(this.cfg);
    if (!await this.#extend(fresh)) throw new Error('máy chủ đang chạy một chuỗi khác');
    if (this.chain.better(fresh.head.height, fresh.head.hash)) this.chain = fresh;
  }
}
