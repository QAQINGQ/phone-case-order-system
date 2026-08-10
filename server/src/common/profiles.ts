/**
 * 采集源画像。
 *
 * 通用的「自动猜字段」逻辑只能兜底，真实站点必须有精确规则，否则会出事：
 * OBrase 的 moMd5Local / moUpdateTimeLocal 每次拉取都在变，
 * 一旦退化成内容哈希去重，每同步一次就会把全量订单重新插一遍。
 */
export interface SourceProfile {
  key: string;
  name: string;

  /** 记录数组的精确路径，取不到时才回退到自动探测 */
  listPath?: string;
  /** 总条数的精确路径 */
  totalPath?: string;
  /** 总页数路径，用于提前判断是否还有下一页 */
  pageCountPath?: string;

  /** 去重主键候选，按优先级 */
  idKeys: string[];
  /** 下单时间候选，按优先级 */
  timeKeys: string[];
  /**
   * 算内容哈希时要剔除的字段。
   * 这些字段每次拉取都在变，留着会让「内容有没有变」的判断永远为真。
   */
  volatileKeys: string[];

  /** 子单数组所在字段 */
  itemsKey?: string;
  /** 子单字段映射：统一名 -> 原始字段候选 */
  itemMap?: Record<string, string[]>;
  /** 图片相对路径时拼接的站点域名（防盗链代理也会用到） */
  imageBase?: string;

  /** 主单标准化字段映射：统一名 -> 原始字段候选 */
  normMap: Record<string, string[]>;

  /** 销售站点取值字段（原文字段名）。多鸿取 shopName，汉森取 platformShopName */
  salesSiteKey?: string;

  /** 管理后台默认展示的标准化列，按顺序 */
  defaultColumns: string[];
}

/** 标准化字段的中文标题，前后台共用 */
export const NORM_LABELS: Record<string, string> = {
  orderNo: '订单号',
  status: '订单状态',
  statusCode: '状态码',
  orderTime: '下单时间',
  payTime: '付款时间',
  shipTime: '发货时间',
  trackingNo: '物流单号',
  carrier: '物流方式',
  buyerName: '收件人',
  buyerNick: '买家账号',
  country: '国家地区',
  province: '省州',
  city: '城市',
  district: '区/县',
  address: '收件地址',
  zip: '邮编',
  phone: '联系电话',
  refundStatus: '退款状态',
  shop: '店铺',
  warehouse: '仓库',
  itemCount: '商品件数',
  amount: '订单金额',
  freight: '运费',
  remark: '备注',
  channel: '订单来源',
};

export const PROFILES: Record<string, SourceProfile> = {
  obrase: {
    key: 'obrase',
    name: 'OBrase 订单',
    listPath: 'data.list',
    totalPath: 'data.rowCount',
    pageCountPath: 'data.pageCount',
    imageBase: 'https://fx.obrase.com',

    // tid 是主单号，10 条样本里唯一
    idKeys: ['tid', 'moId', 'moFromId'],
    // created 与 payTime 一致，moCreateTime 是系统下载时间，排后面
    timeKeys: ['created', 'payTime', 'moCreateTime'],
    // 销售站点取值字段：多鸿取 shopName（如 "Temu-TMO1W-Sweetyshell"）
    salesSiteKey: 'shopName',
    volatileKeys: [
      'moMd5Local',
      'moMd5Remote',
      'moUpdateTimeLocal',
      'moUpdateTimeRemote',
      'dwTime',
      'downloadTime',
      // 这个字段名叫 buyerEmail，实际塞的是一个每次都变的时间戳
      'buyerEmail',
      'flow',
    ],

    itemsKey: 'orders',
    itemMap: {
      itemId: ['oid'],
      skuId: ['sourceOutSkuId'],
      title: ['title'],
      sku: ['skuPropertiesName'],
      skuCode: ['outerSkuId', 'skuId'],
      qty: ['num'],
      image: ['picPath'],
      itemStatus: ['status'],
      price: ['price'],
      barcode: ['barcode'],
    },

    normMap: {
      orderNo: ['tid'],
      status: ['status'],
      statusCode: ['statusEn'],
      orderTime: ['created', 'payTime'],
      payTime: ['payTime'],
      trackingNo: ['outSid'],
      carrier: ['expressName'],
      buyerName: ['receiverName'],
      buyerNick: ['buyerNick'],
      // 这个站点把国家塞在 idCard 字段里
      country: ['idCard'],
      province: ['receiverState'],
      city: ['receiverCity'],
      address: ['receiverAddress'],
      zip: ['receiverZip'],
      phone: ['receiverMobile', 'receiverPhone'],
      shop: ['shopName'],
      warehouse: ['depotName'],
      itemCount: ['orderTotal'],
      amount: ['payment', 'totalFee'],
      freight: ['postFee'],
      remark: ['buyerMessage', 'sellerMemo', 'innerMemo'],
      channel: ['sourceType'],
    },

    defaultColumns: [
      'orderNo',
      'status',
      'orderTime',
      'buyerName',
      'country',
      'city',
      'trackingNo',
      'carrier',
      'itemCount',
      'shop',
    ],
  },

  // hosonshop：响应为 { code, message, data:{ records[], total, size, current, pages } }
  // 接口分页参数用 current / size（MyBatis-Plus 风格）
  hosonshop: {
    key: 'hosonshop',
    name: 'Hosonshop 订单',
    listPath: 'data.records',
    totalPath: 'data.total',
    pageCountPath: 'data.pages',
    imageBase: 'https://hosonshop.com',

    // platformOid 是平台订单号，id 是系统内主键，两者都唯一，platformOid 优先作为展示用订单号
    idKeys: ['platformOid', 'id'],
    timeKeys: ['orderTime', 'payTime'],
    // 销售站点取值字段：汉森取 platformShopName
    salesSiteKey: 'platformShopName',
    // 这些字段每次拉取都会变（overduePeriod 是实时算的逾期天数；decoding* 是商品解码产物，会闪烁），
    // 留着会让「内容有没有变」一直为真，剔除后只认真正的业务状态变化
    volatileKeys: [
      'overduePeriod',
      'todayCanDeliver',
      'surfaced',
      'decodingState',
      'decodingProcessState',
      'decodingFailureReason',
      'decodingType',
      'decodingAgingState',
      'decodingSource',
    ],

    itemsKey: 'goodsList',
    itemMap: {
      itemId: ['id', 'platformOllId'],
      // platformSkuId 是平台 SKU 主键，单独作为 skuId 列；outerId 才是外部编码(skuCode)
      skuId: ['platformSkuId'],
      // 注意字段名是 tittle（少了一个 e），别写成 title
      title: ['tittle', 'title'],
      sku: ['specification'],
      skuCode: ['outerId', 'mappingSkuCode'],
      qty: ['num'],
      image: ['skuImage'],
      itemStatus: ['status'],
      price: ['price', 'sellPrice'],
      barcode: ['labelBarcode'],
    },

    normMap: {
      orderNo: ['platformOid', 'id'],
      status: ['platformStatus'],
      orderTime: ['orderTime', 'payTime'],
      payTime: ['payTime'],
      trackingNo: ['courierNumber'],
      carrier: ['deliveryCourierName'],
      buyerName: ['consigneeName'],
      buyerNick: ['openBuyerNick'],
      country: ['receiverCountry'],
      province: ['receiverProvince'],
      city: ['receiverCity'],
      district: ['receiverDistrict'],
      address: ['address', 'addressTwo'],
      zip: ['postcode'],
      phone: ['phone'],
      shop: ['shopName', 'platformShopName'],
      warehouse: ['toFactoryName'],
      itemCount: ['goodsTotalQty'],
      amount: ['payment', 'receivedPayment'],
      remark: ['buyerRemark', 'sellerRemark', 'factoryRemark', 'innerRemark'],
      channel: ['platformType'],
      refundStatus: ['refundStatus'],
    },

    defaultColumns: [
      'orderNo',
      'status',
      'orderTime',
      'buyerName',
      'country',
      'province',
      'trackingNo',
      'carrier',
      'itemCount',
      'shop',
      'amount',
    ],
  },
};

export function getProfile(key: string): SourceProfile | undefined {
  return PROFILES[key];
}
