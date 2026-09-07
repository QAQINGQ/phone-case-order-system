import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { pinyin } from 'pinyin-pro';
import * as XLSX from 'xlsx-js-style';
import type { Response } from 'express';
import {
  SalesSite,
  SalesSiteDocument,
  Factory,
  FactoryDocument,
  CourierRule,
  CourierRuleDocument,
  EncodeRule,
  EncodeRuleDocument,
  Material,
  MaterialDocument,
  FactoryProductSpec,
  FactoryProductSpecDocument,
  ShippingTemplateRule,
  ShippingTemplateRuleDocument,
} from './master.schemas';
import { CrudService } from './generic.service';

function normalizeList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((v) => String(v).trim()).filter(Boolean))];
}

function materialInitials(name: string): string {
  return pinyin(name, { pattern: 'first', toneType: 'none', type: 'array' })
    .join('')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
}

// 分段编码允许使用小数点，例如：2.0FGCX；避免首尾或连续小数点造成歧义。
const MATERIAL_CODE_PATTERN = /^[A-Z0-9]+(?:\.[A-Z0-9]+)*$/;

function mergedCellMatrix(sheet: XLSX.WorkSheet): unknown[][] {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false });
  for (const range of sheet['!merges'] || []) {
    const value = matrix[range.s.r]?.[range.s.c] ?? '';
    for (let row = range.s.r; row <= range.e.r; row += 1) {
      matrix[row] ||= [];
      for (let column = range.s.c; column <= range.e.c; column += 1) matrix[row][column] = value;
    }
  }
  return matrix;
}

function importedEnabled(value: unknown): boolean {
  const normalized = String(value ?? '').trim().toLowerCase();
  return !['否', '停用', '停售', 'false', '0', 'no'].includes(normalized);
}

function normalizeCompatibleModels(value: unknown, factoryModel = ''): string[] {
  const values = Array.isArray(value) ? value : [value];
  const normalizedFactoryModel = String(factoryModel || '').trim().toUpperCase();
  return [...new Set(values
    .flatMap((item) => String(item ?? '').split(/[，,、;；/\\|\n\r]+/))
    .map((item) => item.trim())
    .filter((item) => item && item.toUpperCase() !== normalizedFactoryModel))];
}

function normalizedTemplateName(value: unknown): string {
  return String(value || '').trim().toLowerCase().replace(/[\s\-_—–·.,，。/\\()（）\[\]【】]+/g, '');
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = left[i - 1] === right[j - 1]
        ? diagonal
        : Math.min(diagonal, above, previous[j - 1]) + 1;
      diagonal = above;
    }
  }
  return previous[right.length];
}

function nameSimilarity(left: unknown, right: unknown): number {
  const a = normalizedTemplateName(left);
  const b = normalizedTemplateName(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const lengthRatio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  if ((a.includes(b) || b.includes(a)) && lengthRatio >= 0.75) return 0.9 + lengthRatio * 0.1;
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

@Controller('api/sales-sites')
export class SalesSitesController {
  constructor(
    @InjectModel(SalesSite.name) private readonly model: Model<SalesSiteDocument>,
    @InjectModel(Factory.name) private readonly factoryModel: Model<FactoryDocument>,
  ) {}

  @Get()
  list() {
    return this.model.find().populate('factoryId', 'code name').sort({ createdAt: -1 }).lean();
  }

  @Post()
  async create(@Body() body: any) {
    const factoryId = await this.resolveFactory(body);
    const name = String(body.name || '').trim();
    if (!name) throw new BadRequestException('站点名称不能为空');
    const base = materialInitials(name) || 'SITE';
    let code = base;
    let suffix = 2;
    while (await this.model.exists({ code })) code = `${base}${suffix++}`;
    return this.model.create({ ...body, name, code, source: body.source || 'business', factoryId });
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() body: any) {
    const factoryId = await this.resolveFactory(body);
    return this.model.findByIdAndUpdate(id, { ...body, factoryId }, { new: true }).lean();
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.model.findByIdAndDelete(id).lean();
  }

  private async resolveFactory(body: any): Promise<Types.ObjectId> {
    const code = String(body.factoryCode || '').trim().toUpperCase();
    const name = String(body.factoryName || '').trim();
    if (!code || !name) throw new BadRequestException('工厂编码和工厂名称不能为空');
    const factory = await this.factoryModel.findOneAndUpdate(
      { code },
      { $set: { name }, $setOnInsert: { contact: '', remark: '' } },
      { new: true, upsert: true },
    );
    return factory._id;
  }
}

@Controller('api/factories')
export class FactoriesController {
  private readonly crud: CrudService<Factory>;
  constructor(
    @InjectModel(Factory.name) model: Model<FactoryDocument>,
    @InjectModel(SalesSite.name) private readonly siteModel: Model<SalesSiteDocument>,
    @InjectModel(FactoryProductSpec.name)
    private readonly specModel: Model<FactoryProductSpecDocument>,
  ) {
    this.crud = new CrudService(model);
  }
  @Get() list() {
    return this.crud.list();
  }
  @Post() create(@Body() body: any) {
    return this.crud.create(body);
  }
  @Put(':id') update(@Param('id') id: string, @Body() body: any) {
    return this.crud.update(id, body);
  }
  @Delete(':id') async remove(@Param('id') id: string) {
    const [siteRefs, specRefs] = await Promise.all([
      this.siteModel.countDocuments({ factoryId: id }),
      this.specModel.countDocuments({ factoryId: id }),
    ]);
    if (siteRefs || specRefs) {
      throw new ConflictException(`该工厂已被 ${siteRefs} 个站点、${specRefs} 条产品规格引用，不能删除`);
    }
    return this.crud.remove(id);
  }
}

@Controller('api/materials')
export class MaterialsController {
  constructor(
    @InjectModel(Material.name) private readonly model: Model<MaterialDocument>,
    @InjectModel(FactoryProductSpec.name)
    private readonly specModel: Model<FactoryProductSpecDocument>,
  ) {}

  @Get()
  async list(@Query('type') type?: string) {
    const normalizedType = type === 'gift' ? 'gift' : type === 'material' ? 'material' : '';
    // 升级前未记录 type 的数据均视为材质，无需额外迁移即可显示。
    const filter = normalizedType === 'material' ? { $or: [{ type: 'material' }, { type: { $exists: false } }] } : normalizedType ? { type: normalizedType } : {};
    const rows = await this.model.find(filter).sort({ name: 1 }).lean();
    const counts = await this.specModel.aggregate([
      { $group: { _id: '$materialId', count: { $sum: 1 } } },
    ]);
    const countMap = new Map(counts.map((x) => [String(x._id), x.count]));
    return rows.map((row) => ({ ...row, referenceCount: countMap.get(String(row._id)) || 0 }));
  }

  @Get('code-preview')
  preview(@Query('name') name = '') {
    return { code: materialInitials(name.trim()) };
  }

  @Post('import')
  async importExcel(@Body() body: any) {
    const fileName = String(body.fileName || '').trim();
    const base64 = String(body.base64 || '');
    const type = body.type === 'gift' ? 'gift' : 'material';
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
    const sheet = workbook.Sheets['材质编码'];
    if (!sheet) throw new BadRequestException('未找到“材质编码”工作表，请使用下载的模板导入');
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    const headers = rows.length ? Object.keys(rows[0]) : [];
    if (!headers.includes('材质名称') || !headers.includes('材质编码')) {
      throw new BadRequestException('“材质编码”工作表必须包含“材质名称”和“材质编码”字段');
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const conflicts: string[] = [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const excelRow = index + 2;
      const name = String(row['材质名称'] || '').trim();
      const code = String(row['材质编码'] || materialInitials(name)).trim().toUpperCase();
      const remark = String(row['备注'] || '').trim();
      const enabled = importedEnabled(row['状态']);
      if (!name) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：材质名称为空，已跳过`);
        continue;
      }
      if (!code || !MATERIAL_CODE_PATTERN.test(code)) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：材质编码仅支持字母、数字和小数点，且小数点不能连续或置于首尾，已跳过`);
        continue;
      }

      const [byName, byCode] = await Promise.all([
        this.model.findOne({ name }),
        this.model.findOne({ code }),
      ]);
      if (byName && byCode && String(byName._id) !== String(byCode._id)) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：名称“${name}”和编码“${code}”分别属于不同材质，请先核对`);
        continue;
      }
      const existing = byName || byCode;
      if (!existing) {
        await this.model.create({ name, code, type, enabled, remark, aliases: [], codeAliases: [] });
        created += 1;
        continue;
      }

      const aliases = normalizeList(existing.aliases);
      const codeAliases = normalizeList(existing.codeAliases).map((x) => x.toUpperCase());
      if (existing.name !== name && !aliases.includes(existing.name)) aliases.push(existing.name);
      if (existing.code !== code && !codeAliases.includes(existing.code)) codeAliases.push(existing.code);
      if ((existing.type || 'material') !== type) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：名称或编码已存在于${existing.type === 'gift' ? '赠品' : '材质'}分类，不能跨分类覆盖`);
        continue;
      }
      existing.set({ name, code, type, enabled, remark, aliases, codeAliases });
      await existing.save();
      updated += 1;
    }
    return { ok: true, fileName, created, updated, skipped, conflicts };
  }

  @Post()
  async create(@Body() body: any) {
    const name = String(body.name || '').trim();
    if (!name) throw new BadRequestException('材质名称不能为空');
    const code = String(body.code || materialInitials(name)).trim().toUpperCase();
    if (!code) throw new BadRequestException('无法自动生成材质编码，请手工填写');
    if (!MATERIAL_CODE_PATTERN.test(code)) {
      throw new BadRequestException('材质编码仅支持字母、数字和小数点，且小数点不能连续或置于首尾');
    }
    if (await this.model.exists({ $or: [{ code }, { name }] })) {
      throw new ConflictException('材质编码或名称已存在，请使用已有材质或修改编码');
    }
    const type = body.type === 'gift' ? 'gift' : 'material';
    return this.model.create({
      ...body,
      type,
      name,
      code,
      aliases: normalizeList(body.aliases),
      codeAliases: normalizeList(body.codeAliases).map((x) => x.toUpperCase()),
    });
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() body: any) {
    const current = await this.model.findById(id);
    if (!current) throw new NotFoundException('材质不存在');
    const name = String(body.name || '').trim();
    const code = String(body.code || '').trim().toUpperCase();
    if (!name || !code) throw new BadRequestException('材质名称和编码不能为空');
    if (!MATERIAL_CODE_PATTERN.test(code)) {
      throw new BadRequestException('材质编码仅支持字母、数字和小数点，且小数点不能连续或置于首尾');
    }
    if (await this.model.exists({ _id: { $ne: id }, $or: [{ code }, { name }] })) {
      throw new ConflictException('材质编码或名称已存在');
    }
    const aliases = normalizeList(body.aliases ?? current.aliases);
    const codeAliases = normalizeList(body.codeAliases ?? current.codeAliases).map((x) => x.toUpperCase());
    if (current.name !== name && !aliases.includes(current.name)) aliases.push(current.name);
    if (current.code !== code && !codeAliases.includes(current.code)) codeAliases.push(current.code);
    const type = body.type === 'gift' ? 'gift' : current.type || 'material';
    return this.model
      .findByIdAndUpdate(id, { ...body, type, name, code, aliases, codeAliases }, { new: true })
      .lean();
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const refs = await this.specModel.countDocuments({ materialId: id });
    if (refs) throw new ConflictException(`该材质已被 ${refs} 条工厂产品规格引用，不能删除，请改为停用`);
    return this.model.findByIdAndDelete(id).lean();
  }
}

@Controller('api/factory-product-specs')
export class FactoryProductSpecsController {
  constructor(
    @InjectModel(FactoryProductSpec.name)
    private readonly model: Model<FactoryProductSpecDocument>,
    @InjectModel(Factory.name) private readonly factoryModel: Model<FactoryDocument>,
    @InjectModel(Material.name) private readonly materialModel: Model<MaterialDocument>,
  ) {}

  @Get()
  async list(@Query('factoryId') factoryId?: string) {
    const filter: any = {};
    if (factoryId) {
      if (!Types.ObjectId.isValid(factoryId)) throw new BadRequestException('工厂参数无效');
      // 历史手工新增的数据可能以字符串形式存储，Excel 导入的数据则为 ObjectId。
      // 同时查询两种格式，保证迁移前后的数据都能在当前工厂 Tab 中展示。
      filter.factoryId = { $in: [factoryId, new Types.ObjectId(factoryId)] };
    }
    const rows = await this.model
      .find(filter)
      .populate('factoryId', 'code name')
      .populate('materialId', 'code name enabled')
      .sort({ createdAt: -1 })
      .lean();
    return rows.map((row: any) => {
      const compatibleModels = normalizeCompatibleModels(
        row.compatibleModels?.length ? row.compatibleModels : row.compatibleModel,
        row.model,
      );
      const platformModels = compatibleModels.length ? compatibleModels : [row.model];
      return {
        ...row,
        compatibleModels,
        platformModel: platformModels[0],
        platformModels,
        pushModel: row.model,
      };
    });
  }

  @Post('import')
  async importExcel(@Body() body: any) {
    const fileName = String(body.fileName || '').trim();
    const base64 = String(body.base64 || '');
    const selectedFactoryId = String(body.factoryId || '').trim();
    if (!Types.ObjectId.isValid(selectedFactoryId)) throw new BadRequestException('请选择要导入的工厂');
    const selectedFactory = await this.factoryModel.findById(selectedFactoryId).lean();
    if (!selectedFactory) throw new BadRequestException('当前工厂不存在');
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
    type ImportRow = {
      excelRow: number;
      factoryCode: string;
      materialCode: string;
      materialName: string;
      model: string;
      compatibleModel: string;
      compatibleModels: string[];
      color: string;
      enabled: boolean;
      remark: string;
    };
    const requiredHeaders = ['工厂编码', '材质编码', '材质名称', '机型', '兼容机型', '颜色', '是否在售', '备注'];
    const parsedRows: ImportRow[] = [];
    let skipped = 0;
    const conflicts: string[] = [];
    const standardSheet = workbook.Sheets['工厂产品规格'];
    const standardRows = standardSheet
      ? XLSX.utils.sheet_to_json<Record<string, unknown>>(standardSheet, { defval: '' })
      : [];
    const standardHeaders = standardRows.length ? Object.keys(standardRows[0]) : [];
    if (requiredHeaders.every((header) => standardHeaders.includes(header))) {
      standardRows.forEach((row, index) => {
        const model = String(row['机型'] || '').trim();
        const compatibleModels = normalizeCompatibleModels(row['兼容机型'], model);
        parsedRows.push({
          excelRow: index + 2,
          factoryCode: String(row['工厂编码'] || '').trim().toUpperCase(),
          materialCode: String(row['材质编码'] || '').trim().toUpperCase(),
          materialName: String(row['材质名称'] || '').trim(),
          model,
          compatibleModel: compatibleModels.join(','),
          compatibleModels,
          color: String(row['颜色'] || '').trim().replace(/\[\d+\]$/, ''),
          enabled: importedEnabled(row['是否在售']),
          remark: String(row['备注'] || '').trim(),
        });
      });
    } else {
      let wideFormatFound = false;
      for (const sheetName of workbook.SheetNames) {
        const matrix = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
          header: 1,
          defval: '',
          raw: false,
        });
        const headerIndex = matrix.slice(0, 20).findIndex((row) => {
          const cells = row.map((cell) => String(cell || '').replace(/\s/g, ''));
          return ['站点', '工厂', '材质', '型号'].every((keyword) => cells.some((cell) => cell.includes(keyword)));
        });
        if (headerIndex < 0) continue;
        const headers = matrix[headerIndex].map((cell) => String(cell || '').replace(/\s/g, ''));
        const findColumn = (keyword: string) => headers.findIndex((header) => header.includes(keyword));
        const factoryIndex = findColumn('工厂');
        const materialIndex = findColumn('材质');
        const modelIndex = headers.findIndex((header) => header.includes('型号') && !header.includes('兼容'));
        const compatibleModelIndex = findColumn('兼容机型');
        const colorIndexes = headers
          .map((header, index) => ({ header, index }))
          .filter(({ header }) => header.includes('颜色') && !header.includes('开售'))
          .map(({ index }) => index);
        if (factoryIndex < 0 || materialIndex < 0 || modelIndex < 0 || !colorIndexes.length) continue;
        wideFormatFound = true;
        matrix.slice(headerIndex + 1).forEach((row, rowOffset) => {
          const excelRow = headerIndex + rowOffset + 2;
          const factoryCode = String(row[factoryIndex] || '').trim().toUpperCase();
          const materialName = String(row[materialIndex] || '').trim();
          const model = String(row[modelIndex] || '').trim();
          const compatibleModels = compatibleModelIndex >= 0
            ? normalizeCompatibleModels(row[compatibleModelIndex], model)
            : [];
          const colors = colorIndexes
            .map((index) => String(row[index] || '').trim().replace(/\[\d+\]$/, ''))
            .filter(Boolean);
          if (!factoryCode && !materialName && !model && !colors.length) return;
          if (!colors.length) {
            skipped += 1;
            conflicts.push(`第 ${excelRow} 行：至少填写一个颜色，已跳过`);
            return;
          }
          colors.forEach((color) => parsedRows.push({
            excelRow,
            factoryCode,
            materialCode: '',
            materialName,
            model,
            compatibleModel: compatibleModels.join(','),
            compatibleModels,
            color,
            enabled: true,
            remark: '',
          }));
        });
        break;
      }
      if (!wideFormatFound) {
        throw new BadRequestException('无法识别 Excel 格式，请使用下载的宽表模板：站点、工厂ID、材质、型号、兼容机型、颜色1…颜色N');
      }
    }

    let created = 0;
    let updated = 0;
    const seen = new Set<string>();
    for (const row of parsedRows) {
      const { excelRow, factoryCode, materialCode, materialName, model, compatibleModel, compatibleModels, color, enabled, remark } = row;
      if (!factoryCode || (!materialCode && !materialName) || !model || !color) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：工厂编码、材质编码/名称、机型和颜色不能为空，已跳过`);
        continue;
      }

      if (factoryCode !== selectedFactory.code) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：工厂编码“${factoryCode}”与当前 Tab 工厂“${selectedFactory.code}”不一致`);
        continue;
      }

      const factory = selectedFactory;
      const material = await this.materialModel.findOne(materialCode ? { code: materialCode } : { name: materialName }).lean();
      if (!material) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：材质“${materialCode || materialName}”不存在，请先导入材质编码`);
        continue;
      }
      if (materialCode && materialName && material.name !== materialName) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：材质编码“${materialCode}”对应名称为“${material.name}”，与文件不一致`);
        continue;
      }

      const key = [factory._id, material._id, model, color].join('|');
      if (seen.has(key)) {
        skipped += 1;
        conflicts.push(`第 ${excelRow} 行：相同的工厂、材质、机型、颜色在文件中重复，已跳过`);
        continue;
      }
      seen.add(key);
      const filter = { factoryId: factory._id, materialId: material._id, model, color };
      const values = { compatibleModel, compatibleModels, enabled, remark };
      const existing = await this.model.findOne(filter);
      if (existing) {
        existing.set(values);
        await existing.save();
        updated += 1;
      } else {
        await this.model.create({ ...filter, ...values });
        created += 1;
      }
    }
    return { ok: true, fileName, created, updated, skipped, conflicts };
  }

  private async validate(body: any, excludeId?: string) {
    if (!Types.ObjectId.isValid(body.factoryId) || !Types.ObjectId.isValid(body.materialId)) {
      throw new BadRequestException('请选择有效的工厂和材质');
    }
    const [factory, material] = await Promise.all([
      this.factoryModel.findById(body.factoryId).lean(),
      this.materialModel.findById(body.materialId).lean(),
    ]);
    if (!factory) throw new BadRequestException('工厂不存在');
    if (!material) throw new BadRequestException('材质不存在');
    const model = String(body.model || '').trim();
    const compatibleModels = normalizeCompatibleModels(body.compatibleModels ?? body.compatibleModel, model);
    const compatibleModel = compatibleModels.join(',');
    const color = String(body.color || '').trim().replace(/\[\d+\]$/, '');
    if (!model || !color) throw new BadRequestException('机型和颜色不能为空');
    const factoryId = new Types.ObjectId(String(body.factoryId));
    const materialId = new Types.ObjectId(String(body.materialId));
    // 同时兼容旧的字符串 ID，避免已有导入规格被重复新增。
    const filter: any = {
      factoryId: { $in: [String(body.factoryId), factoryId] },
      materialId: { $in: [String(body.materialId), materialId] },
      model,
      color,
    };
    if (excludeId) filter._id = { $ne: excludeId };
    if (await this.model.exists(filter)) {
      throw new ConflictException('相同的工厂、材质、机型、颜色组合已存在');
    }
    const values = { ...body, factoryId, materialId, model, compatibleModel, compatibleModels, color };
    delete values.factorySku;
    return values;
  }

  @Post()
  async create(@Body() body: any) {
    return this.model.create(await this.validate(body));
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() body: any) {
    return this.model.findByIdAndUpdate(id, await this.validate(body, id), { new: true }).lean();
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.model.findByIdAndDelete(id).lean();
  }
}

@Controller('api/shipping-template-rules')
export class ShippingTemplateRulesController {
  private readonly crud: CrudService<ShippingTemplateRule>;
  private readonly indexReady: Promise<void>;
  constructor(@InjectModel(ShippingTemplateRule.name) private readonly model: Model<ShippingTemplateRuleDocument>) {
    this.crud = new CrudService(model);
    this.indexReady = this.removeLegacyCountryUniqueIndex();
  }

  private async removeLegacyCountryUniqueIndex() {
    try {
      const indexes = await this.model.collection.indexes();
      const legacy = indexes.find((index: any) => index.unique && index.key?.countryCode === 1 && Object.keys(index.key).length === 1);
      if (legacy?.name) await this.model.collection.dropIndex(legacy.name);
    } catch (error: any) {
      // 新环境首次启动时集合可能尚未创建，此时不存在需要迁移的旧索引。
      if (error?.code !== 26 && error?.codeName !== 'NamespaceNotFound') throw error;
    }
  }

  private normalize(body: any) {
    const matchType = 'sitePlatform';
    const site = String(body.site || '').trim();
    const platform = String(body.platform || '').trim();
    const addressMatchType = 'country';
    const countryCode = String(body.countryCode || '').trim().toUpperCase();
    const countryName = String(body.countryName || '').trim();
    const warehouse = String(body.warehouse || '').trim();
    const applicableMaterials = normalizeList(body.applicableMaterials);
    const templateName = String(body.templateName || '').trim();
    if (!site) throw new BadRequestException('站点不能为空');
    if (!platform) throw new BadRequestException('平台不能为空');
    if (!templateName) throw new BadRequestException('面单模板名称不能为空');
    return {
      ...body,
      matchType,
      addressMatchType,
      regionName: '',
      warehouse,
      applicableMaterials,
      site,
      platform,
      countryCode,
      countryName,
      countryAliases: normalizeList(body.countryAliases),
      states: [],
      templateName,
    };
  }

  private async similarNames(name: string, excludeId?: string) {
    const filter: any = {};
    if (excludeId && Types.ObjectId.isValid(excludeId)) filter._id = { $ne: excludeId };
    const rows = await this.model.find(filter, { templateName: 1, matchType: 1, site: 1, platform: 1, countryCode: 1 }).lean();
    return rows
      .map((row: any) => ({ ...row, similarity: nameSimilarity(name, row.templateName) }))
      .filter((row: any) => row.similarity >= 0.86)
      .sort((a: any, b: any) => b.similarity - a.similarity)
      .slice(0, 5);
  }

  private async assertTemplateNameUnique(name: string, excludeId?: string) {
    const similar = (await this.similarNames(name, excludeId))
      .filter((item: any) => String(item.templateName).trim().toLowerCase() !== name.trim().toLowerCase());
    if (similar.length) {
      throw new ConflictException(`面单名称与已有“${similar.map((item: any) => item.templateName).join('、')}”过于相似，请使用已有名称或调整后再保存`);
    }
  }

  private async assertNotDuplicate(rule: any, excludeId?: string) {
    const filter: any = { matchType: rule.matchType };
    if (excludeId) filter._id = { $ne: excludeId };
    filter.site = rule.site;
    filter.platform = rule.platform;
    filter.countryName = rule.countryName;
    if (rule.applicableMaterials.length) {
      filter.applicableMaterials = { $in: rule.applicableMaterials };
    } else {
      filter.$or = [{ applicableMaterials: { $size: 0 } }, { applicableMaterials: { $exists: false } }];
    }
    if (await this.model.exists(filter)) {
      const label = rule.applicableMaterials.length
        ? `站点“${rule.site}”/平台“${rule.platform}”/国家“${rule.countryName}”中相同或重叠的材质例外规则`
        : `站点“${rule.site}”/平台“${rule.platform}”/国家“${rule.countryName}”的默认规则`;
      throw new ConflictException(`${label}已配置面单模板，请编辑已有规则`);
    }
  }

  @Get('import-template')
  downloadImportTemplate(@Res() response: Response) {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['平台', '站点', '仓库', '到货国家', '推单快递模板'],
      ['shein', '欧洲站点', '德国仓', '德国', '海外易仓DHLKleinpaket'],
      ['shein', '欧洲站点', '德国仓', '波兰', '海外华硕DHL泛欧'],
    ]);
    sheet['!cols'] = [{ wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 34 }];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, '国家面单模板');
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', "attachment; filename*=UTF-8''shipping-template-import-template.xlsx");
    response.send(XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }));
  }

  @Post('import')
  async importExcel(@Body() body: any) {
    const fileName = String(body.fileName || '').trim();
    const base64 = String(body.base64 || '').replace(/^data:.*?;base64,/, '');
    if (!/\.xlsx?$/i.test(fileName)) throw new BadRequestException('只支持 .xlsx 或 .xls 文件');
    if (!base64) throw new BadRequestException('导入文件不能为空');
    if (Buffer.byteLength(base64, 'base64') > 30 * 1024 * 1024) throw new BadRequestException('导入文件不能超过 30MB');

    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(Buffer.from(base64, 'base64'), { type: 'buffer' });
    } catch {
      throw new BadRequestException('Excel 文件无法读取，请确认文件未损坏');
    }

    const headers = ['平台', '站点', '仓库', '到货国家', '推单快递模板'];
    let rows: { excelRow: number; platform: string; site: string; warehouse: string; countryName: string; templateName: string }[] = [];
    for (const sheetName of workbook.SheetNames) {
      const matrix = mergedCellMatrix(workbook.Sheets[sheetName]);
      const headerRow = matrix.slice(0, 20).findIndex((row) =>
        headers.every((header, index) => String(row[index] || '').replace(/\s/g, '') === header),
      );
      if (headerRow < 0) continue;
      rows = matrix.slice(headerRow + 1).map((row, index) => ({
        excelRow: headerRow + index + 2,
        platform: String(row[0] || '').trim(),
        site: String(row[1] || '').trim(),
        warehouse: String(row[2] || '').trim(),
        countryName: String(row[3] || '').trim(),
        templateName: String(row[4] || '').trim(),
      }));
      break;
    }
    if (!rows.length) {
      throw new BadRequestException('无法识别 Excel 格式：第一行字段必须依次为“平台、站点、仓库、到货国家、推单快递模板”');
    }

    await this.indexReady;
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const conflicts: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const values = [row.platform, row.site, row.templateName];
      if (!values.some(Boolean)) continue;
      if (values.some((value) => !value)) {
        skipped += 1;
        conflicts.push(`第 ${row.excelRow} 行：平台、站点和推单快递模板不能为空，已跳过`);
        continue;
      }
      const key = [row.site, row.platform, row.warehouse, row.countryName, row.templateName]
        .map((value) => value.toLowerCase())
        .join('|');
      if (seen.has(key)) {
        skipped += 1;
        conflicts.push(`第 ${row.excelRow} 行：站点、平台、仓库、到货国家和推单快递模板完全相同，已跳过`);
        continue;
      }
      seen.add(key);
      const rule = this.normalize({ ...row, enabled: true, applicableMaterials: [] });
      try {
        const existing = await this.model.findOne({
          matchType: 'sitePlatform', site: rule.site, platform: rule.platform, warehouse: rule.warehouse,
          countryName: rule.countryName, templateName: rule.templateName,
          $or: [{ applicableMaterials: { $size: 0 } }, { applicableMaterials: { $exists: false } }],
        });
        await this.assertTemplateNameUnique(rule.templateName, existing ? String(existing._id) : undefined);
        if (existing) {
          existing.set(rule);
          await existing.save();
          updated += 1;
        } else {
          await this.model.create(rule);
          created += 1;
        }
      } catch (error: any) {
        skipped += 1;
        conflicts.push(`第 ${row.excelRow} 行：${error?.message || '导入失败'}，已跳过`);
      }
    }
    return { ok: true, fileName, created, updated, skipped, conflicts };
  }

  @Get() async list() {
    await this.indexReady;
    const rows = await this.model.find().lean();
    const order: Record<string, number> = { sitePlatform: 1, site: 2, platform: 3, countryState: 4, country: 5 };
    return rows.sort((a: any, b: any) => (order[a.matchType || 'country'] - order[b.matchType || 'country']) || String(a.site || a.platform || a.countryCode).localeCompare(String(b.site || b.platform || b.countryCode)));
  }
  @Get('name-similarity') async nameSimilarity(@Query('name') name = '', @Query('excludeId') excludeId?: string) {
    const value = String(name).trim();
    const matches = value ? await this.similarNames(value, excludeId) : [];
    return { matches: matches.filter((item: any) => String(item.templateName).trim().toLowerCase() !== value.toLowerCase()) };
  }
  @Post() async create(@Body() body: any) {
    await this.indexReady;
    const rule = this.normalize(body);
    await this.assertTemplateNameUnique(rule.templateName);
    await this.assertNotDuplicate(rule);
    return this.crud.create(rule);
  }
  @Put(':id') async update(@Param('id') id: string, @Body() body: any) {
    await this.indexReady;
    const rule = this.normalize(body);
    await this.assertTemplateNameUnique(rule.templateName, id);
    await this.assertNotDuplicate(rule, id);
    return this.crud.update(id, rule);
  }
  @Delete(':id') remove(@Param('id') id: string) {
    return this.crud.remove(id);
  }
}

// 保留旧接口，兼容已经存在的配置和调用。
@Controller('api/courier-rules')
export class CourierRulesController {
  private readonly crud: CrudService<CourierRule>;
  constructor(@InjectModel(CourierRule.name) model: Model<CourierRuleDocument>) {
    this.crud = new CrudService(model);
  }
  @Get() list() { return this.crud.list(); }
  @Post() create(@Body() body: any) { return this.crud.create(body); }
  @Put(':id') update(@Param('id') id: string, @Body() body: any) { return this.crud.update(id, body); }
  @Delete(':id') remove(@Param('id') id: string) { return this.crud.remove(id); }
}

@Controller('api/encode-rules')
export class EncodeRulesController {
  private readonly crud: CrudService<EncodeRule>;
  constructor(@InjectModel(EncodeRule.name) model: Model<EncodeRuleDocument>) {
    this.crud = new CrudService(model);
  }
  @Get() list() { return this.crud.list(); }
  @Post() create(@Body() body: any) { return this.crud.create(body); }
  @Put(':id') update(@Param('id') id: string, @Body() body: any) { return this.crud.update(id, body); }
  @Delete(':id') remove(@Param('id') id: string) { return this.crud.remove(id); }
}
