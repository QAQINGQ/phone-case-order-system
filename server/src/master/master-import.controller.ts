import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { pinyin } from 'pinyin-pro';
import * as XLSX from 'xlsx-js-style';
import {
  Factory,
  FactoryDocument,
  SalesSite,
  SalesSiteDocument,
} from './master.schemas';

function siteInitials(name: string): string {
  return pinyin(name, { pattern: 'first', toneType: 'none', type: 'array' })
    .join('')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
}

function importedEnabled(value: unknown): boolean {
  const normalized = String(value ?? '').trim().toLowerCase();
  return !['否', '停用', 'false', '0', 'no'].includes(normalized);
}

/**
 * 站点工厂关系 Excel 初始化导入。
 * 前端管理页调用 POST /api/master-data/import，工作表名称为“站点工厂”。
 * 每行维护一个站点及其对应工厂：站点名称和工厂编码不能为空；
 * 工厂按编码自动创建/更新；同名站点更新为本次文件中的工厂，重复导入不会清空已有数据。
 */
@Controller('api/master-data')
export class MasterDataImportController {
  constructor(
    @InjectModel(SalesSite.name) private readonly siteModel: Model<SalesSiteDocument>,
    @InjectModel(Factory.name) private readonly factoryModel: Model<FactoryDocument>,
  ) {}

  @Post('import')
  async importExcel(@Body() body: any) {
    const fileName = String(body.fileName || '').trim();
    const base64 = String(body.base64 || '');
    if (!/\.xlsx?$/i.test(fileName)) throw new BadRequestException('只支持 .xlsx 或 .xls 文件');
    if (!base64) throw new BadRequestException('导入文件不能为空');
    if (Buffer.byteLength(base64, 'base64') > 30 * 1024 * 1024) {
      throw new BadRequestException('导入文件不能超过 30MB');
    }

    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(Buffer.from(base64, 'base64'), { type: 'buffer' });
    } catch {
      throw new BadRequestException('Excel 文件无法读取，请确认文件未损坏');
    }
    const sheet = workbook.Sheets['站点工厂'];
    if (!sheet) throw new BadRequestException('未找到“站点工厂”工作表，请使用下载的模板导入');
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    const headers = rows.length ? Object.keys(rows[0]) : [];
    if (!headers.includes('站点名称') || !headers.includes('工厂编码')) {
      throw new BadRequestException('“站点工厂”工作表必须包含“站点名称”和“工厂编码”字段');
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const conflicts: string[] = [];
    const seenNames = new Set<string>();
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const excelRow = index + 2;
      const name = String(row['站点名称'] || '').trim();
      const factoryCode = String(row['工厂编码'] || '').trim().toUpperCase();
      const factoryName = String(row['工厂名称'] || '').trim();
      const source = String(row['采集源'] || row['来源'] || 'business').trim();
      const remark = String(row['备注'] || '').trim();
      const enabled = importedEnabled(row['状态']);
      if (!name || !factoryCode) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：站点名称和工厂编码不能为空，已跳过`);
        continue;
      }
      if (seenNames.has(name)) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：站点名称“${name}”在文件中重复，已跳过（以第一次出现为准）`);
        continue;
      }
      seenNames.add(name);

      // 工厂按编码自动创建/更新，供站点引用
      const factoryPatch: Record<string, unknown> = {};
      if (factoryName) factoryPatch.name = factoryName;
      const factory = await this.factoryModel.findOneAndUpdate(
        { code: factoryCode },
        {
          $set: factoryPatch,
          $setOnInsert: {
            name: factoryName || factoryCode,
            contact: '',
            models: [],
            colors: [],
            shopBindings: [],
            remark: '',
          },
        },
        { new: true, upsert: true },
      );

      // 同名站点更新为本次文件中的工厂
      const existing = await this.siteModel.findOne({ name });
      if (existing) {
        existing.factoryId = factory._id;
        if (enabled !== existing.enabled) existing.enabled = enabled;
        if (remark) existing.remark = remark;
        if (source && source !== 'business') existing.source = source;
        await existing.save();
        updated += 1;
        continue;
      }

      // 新站点：按站点名称自动生成编码，冲突时追加数字后缀
      const base = siteInitials(name) || 'SITE';
      let code = base;
      let suffix = 2;
      while (await this.siteModel.exists({ code })) code = `${base}${suffix++}`;
      await this.siteModel.create({ name, code, source, factoryId: factory._id, enabled, remark });
      created += 1;
    }
    return { ok: true, fileName, created, updated, skipped, conflicts };
  }
}
