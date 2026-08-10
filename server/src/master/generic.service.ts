import { Model } from 'mongoose';

/**
 * 主数据通用 CRUD 服务。各主数据集合结构独立，但增删改查逻辑完全一致，
 * 用泛型复用，避免 4 套近乎相同的 service。
 */
export class CrudService<T> {
  constructor(private readonly model: Model<any>) {}

  list() {
    return this.model.find().sort({ createdAt: -1 }).lean().exec();
  }

  get(id: string) {
    return this.model.findById(id).lean().exec();
  }

  create(body: any) {
    return this.model.create(body);
  }

  update(id: string, body: any) {
    return this.model.findByIdAndUpdate(id, body, { new: true }).lean().exec();
  }

  remove(id: string) {
    return this.model.findByIdAndDelete(id).lean().exec();
  }
}
