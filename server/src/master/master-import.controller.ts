import { BadRequestException, Body, Controller, Get, Post, Res } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { pinyin } from 'pinyin-pro';
import * as XLSX from 'xlsx-js-style';
import type { Response } from 'express';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  Factory,
  FactoryDocument,
  SalesSite,
  SalesSiteDocument,
} from './master.schemas';

const text = (value: unknown) => (value == null ? '' : String(value).trim());
const initials = (value: string) =>
  pinyin(value, { pattern: 'first', toneType: 'none', type: 'array' })
    .join('')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();

type SiteRelation = {
  siteName: string;
  factoryCode: string;
  factoryName: string;
  enabled: boolean;
  remark: string;
};

@Controller('api/master-data')
export class MasterDataImportController {
  constructor(
    @InjectModel(SalesSite.name) private readonly siteModel: Model<SalesSiteDocument>,
    @InjectModel(Factory.name) private readonly factoryModel: Model<FactoryDocument>,
  ) {}

  @Get('import-template')
  downloadTemplate(@Res() response: Response) {
    const buffer = readFileSync(resolve(process.cwd(), 'assets', 'master-data-import-template.xlsx'));
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', "attachment; filename*=UTF-8''site-factory-import-template.xlsx");
    response.send(buffer);
  }

  @Post('import')
  async importExcel(@Body() body: { fileName?: string; base64?: string }) {
    const fileName = text(body.fileName);
    if (!/\.xlsx?$/i.test(fileName)) throw new BadRequestException('请选择 .xlsx 或 .xls 文件');
    const encoded = text(body.base64).replace(/^data:.*?;base64,/, '');
    if (!encoded) throw new BadRequestException('文件内容为空');
    const buffer = Buffer.from(encoded, 'base64');
    if (buffer.length > 30 * 1024 * 1024) throw new BadRequestException('Excel 文件不能超过 30MB');

    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false });
    } catch {
      throw new BadRequestException('Excel 文件无法解析，请检查文件是否损坏');
    }

    const relations = this.readRelations(workbook);
    if (!relations.length) {
      throw new BadRequestException('没有读取到站点工厂关系，请使用标准模板并检查表头');
    }

    const conflicts: string[] = [];
    const deduplicated = new Map<string, SiteRelation>();
    for (const relation of relations) {
      const previous = deduplicated.get(relation.siteName);
      if (previous && previous.factoryCode !== relation.factoryCode) {
        conflicts.push(`站点“${relation.siteName}”存在多个工厂，使用最后一条：${relation.factoryCode}`);
      }
      deduplicated.set(relation.siteName, relation);
    }

    const factoryCodes = new Set<string>();
    for (const relation of deduplicated.values()) {
      const factory = await this.factoryModel.findOneAndUpdate(
        { code: relation.factoryCode },
        { $set: { name: relation.factoryName }, $setOnInsert: { contact: '', remark: '' } },
        { new: true, upsert: true },
      );
      factoryCodes.add(relation.factoryCode);

      const current = await this.siteModel.findOne({ name: relation.siteName }).lean();
      let code = current?.code;
      if (!code) {
        const base = initials(relation.siteName) || 'SITE';
        code = base;
        let suffix = 2;
        while (await this.siteModel.exists({ code })) code = `${base}${suffix++}`;
      }
      await this.siteModel.findOneAndUpdate(
        { name: relation.siteName },
        {
          $set: {
            factoryId: factory._id,
            enabled: relation.enabled,
            remark: relation.remark,
          },
          $setOnInsert: { code, source: 'business' },
        },
        { new: true, upsert: true },
      );
    }

    return {
      ok: true,
      fileName,
      sites: deduplicated.size,
      factories: factoryCodes.size,
      skipped: relations.length - deduplicated.size,
      conflicts: conflicts.slice(0, 50),
    };
  }

  private rows(workbook: XLSX.WorkBook, sheetName: string): any[][] {
    const sheet = workbook.Sheets[sheetName];
    return sheet ? XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '', raw: false }) : [];
  }

  private readRelations(workbook: XLSX.WorkBook): SiteRelation[] {
    const result: SiteRelation[] = [];
    for (const sheetName of workbook.SheetNames) {
      const rows = this.rows(workbook, sheetName);
      const header = rows[0] || [];

      // 标准站点工厂模板。
      if (text(header[0]) === '站点名称' && text(header[1]) === '工厂编码') {
        for (const row of rows.slice(1)) {
          const siteName = text(row[0]);
          const factoryCode = text(row[1]).toUpperCase();
          if (!siteName || !factoryCode) continue;
          result.push({
            siteName,
            factoryCode,
            factoryName: text(row[2]) || factoryCode,
            enabled: !['否', '停用', 'FALSE', '0'].includes(text(row[3]).toUpperCase()),
            remark: text(row[4]),
          });
        }
        continue;
      }

      // 兼容最初业务文件的“站点、工厂ID、材质、型号...”格式，只读取前两列。
      if (text(header[0]) === '站点' && text(header[1]) === '工厂ID') {
        for (const row of rows.slice(1)) {
          const siteName = text(row[0]);
          const factoryCode = text(row[1]).toUpperCase();
          if (!siteName || !factoryCode) continue;
          result.push({ siteName, factoryCode, factoryName: factoryCode, enabled: true, remark: 'Excel 初始化导入' });
        }
      }
    }
    return result;
  }
}
