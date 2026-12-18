import { STORAGE_KEYS } from '../types';

/**
 * 体验模式示例数据。
 *
 * 用途：未登录访客点「先体验一下」时，用这份数据填充内存缓存，让页面结构、
 * 交互、示例内容都能看到。**不会写入云端**，刷新即还原。
 * 图片使用 imageManager 在体验模式下生成的占位图，不消耗云存储。
 */
export const demoRecords: Record<string, unknown> = {
  [STORAGE_KEYS.PROFILE]: {
    name: '体验账号',
    signature: '先看看这里能记录什么',
    bio: '这是体验模式下的示例资料。正式登录后，这里的内容会换成你自己的，并且保存在云端，换设备也能看到。',
  },

  [STORAGE_KEYS.GALLERY]: [
    {
      id: 'demo-g1',
      title: '春日午后',
      description: '阳光透过窗帘的缝隙，在书桌上投下斑驳的光影。',
      imageUrls: ['demo_photo_1'],
      category: '摄影',
      createdAt: '2026-11-05T16:00:00.000Z',
      story: '那天正好休息，泡了杯茶，什么也没做。',
    },
    {
      id: 'demo-g2',
      title: '咖啡时光',
      description: '一杯手冲，一本旧书，周末最好的打开方式。',
      imageUrls: ['demo_photo_2'],
      category: '生活',
      createdAt: '2026-11-21T11:30:00.000Z',
    },
    {
      id: 'demo-g3',
      title: '山间漫步',
      description: '远离城市喧嚣，在林子间走了两个小时。',
      imageUrls: ['demo_photo_3'],
      category: '旅行',
      createdAt: '2026-11-29T08:45:00.000Z',
    },
  ],

  [STORAGE_KEYS.GALLERY_CATEGORIES]: ['摄影', '生活', '旅行'],

  [STORAGE_KEYS.MOOD_TEMPLATES]: [
    {
      id: 'demo-t1',
      name: '日常记录',
      content: '<p>今天发生了什么事？</p><p>我的感受：</p>',
      isDefault: true,
    },
    {
      id: 'demo-t2',
      name: '感恩日记',
      content: '<p>今天值得感恩的三件事：</p><ul><li></li><li></li><li></li></ul>',
      isDefault: true,
    },
  ],

  [STORAGE_KEYS.MOOD_ENTRIES]: [
    {
      id: 'demo-m1',
      content: '<p>下午改完了一份拖了很久的材料，终于松了一口气。</p>',
      mood: 'happy',
      createdAt: '2026-12-01T21:10:00.000Z',
      tags: ['日常'],
      location: '福州',
      weather: 'sunny',
      imageUrls: ['demo_journal_1', 'demo_journal_2'],
    },
    {
      id: 'demo-m2',
      content: '<p>天气转凉，走路时觉得风有点硬。</p>',
      mood: 'neutral',
      createdAt: '2026-12-03T19:40:00.000Z',
      tags: ['自然风景'],
      weather: 'cloudy',
    },
    {
      id: 'demo-m3',
      content:
        '<p data-indent="1" style="text-indent: 2em">忙了一整天，还是有一件事没做完，心里有点堵。</p>' +
        '<p>把今天卡住的几个点记下来：</p>' +
        '<ul><li>方案里的数据口径有两套说法，需要统一</li><li>下周的排期还没确认</li><li>晚上没来得及运动</li></ul>' +
        '<ol><li>先确认口径，再改方案</li><li>明天上午把排期问清楚</li></ol>' +
        '<p>写下来之后感觉清楚多了，明天一件一件处理。</p>',
      mood: 'sad',
      createdAt: '2026-12-04T22:05:00.000Z',
      tags: ['学习'],
      weather: 'rain',
    },
    {
      id: 'demo-m4',
      content: '<p>晚上和老朋友通了个电话，聊到以前的事，笑了很久。</p>',
      mood: 'happy',
      createdAt: '2026-12-05T20:30:00.000Z',
      tags: ['美食', '日常'],
      location: '福州 · 达明路',
      weather: 'sunny',
      imageUrls: ['demo_journal_3'],
    },
  ],

  [STORAGE_KEYS.LONGTERM]: {
    matters: [
      {
        id: 'demo-lt-m1',
        name: '川西自驾筹备',
        goal: '2027 年春节，成都出发，走康定、新都桥到稻城亚丁的 8 日自驾环线。',
        icon: '🏔️',
        color: 'sky',
        coverImageId: 'demo_longterm_1',
        categories: [
          { id: 'expense', name: '花销', color: 'amber', kind: 'expense', isDefault: true },
          { id: 'achievement', name: '成就', color: 'green', kind: 'achievement', isDefault: true },
          { id: 'progress', name: '过程', color: 'sky', kind: 'progress', isDefault: true },
          { id: 'route', name: '路线', color: 'violet', kind: 'custom' },
        ],
        displayedCategoryIds: ['expense', 'achievement', 'progress'],
        status: 'active',
        createdAt: '2026-09-12T08:00:00.000Z',
        updatedAt: '2026-12-15T13:30:00.000Z',
      },
      {
        id: 'demo-lt-m2',
        name: '首场半程马拉松',
        goal: '为 2027 年 3 月福州半马备赛，目标 2 小时 15 分内完赛。',
        icon: '🏃',
        color: 'rose',
        coverImageId: 'demo_longterm_2',
        categories: [
          { id: 'expense', name: '花销', color: 'amber', kind: 'expense', isDefault: true },
          { id: 'achievement', name: '成就', color: 'green', kind: 'achievement', isDefault: true },
          { id: 'progress', name: '过程', color: 'sky', kind: 'progress', isDefault: true },
        ],
        status: 'active',
        createdAt: '2026-10-08T08:00:00.000Z',
        updatedAt: '2026-12-14T10:20:00.000Z',
      },
      {
        id: 'demo-lt-m3',
        name: '读完 24 本书',
        goal: '2026 年度阅读计划：每月至少两本，读完写下一段短评。',
        icon: '📚',
        color: 'amber',
        coverImageId: 'demo_longterm_3',
        categories: [
          { id: 'expense', name: '花销', color: 'amber', kind: 'expense', isDefault: true },
          { id: 'achievement', name: '成就', color: 'green', kind: 'achievement', isDefault: true },
          { id: 'progress', name: '过程', color: 'sky', kind: 'progress', isDefault: true },
        ],
        status: 'done',
        createdAt: '2026-01-05T08:00:00.000Z',
        updatedAt: '2026-11-30T12:00:00.000Z',
      },
    ],
    records: [
      {
        id: 'demo-lt-r1',
        matterId: 'demo-lt-m1',
        categoryId: 'expense',
        title: '订好稻城第一晚的住宿',
        content:
          '<p>对比了香格里拉镇三家民宿，选了带地暖那家，含双早、免费停车，出发前 7 天可免费取消。</p>' +
          '<ul><li>房费：¥468 / 晚（含双早）</li><li>押金：¥200，退房后原路退回</li></ul>',
        occurredAt: '2026-12-15T21:30:00.000Z',
        amount: 468,
        imageIds: ['demo_longterm_1', 'demo_longterm_2'],
        createdAt: '2026-12-15T13:30:00.000Z',
        updatedAt: '2026-12-15T13:30:00.000Z',
      },
      {
        id: 'demo-lt-r2',
        matterId: 'demo-lt-m1',
        categoryId: 'achievement',
        title: '装备清单 24 项全部备齐',
        content: '<p>防滑链、氧气瓶、便携充气泵、保温壶全部上车，后备箱刚好放得下。</p>',
        occurredAt: '2026-12-08T10:12:00.000Z',
        achievement: '装备 24 项一次备齐',
        imageIds: ['demo_longterm_3', 'demo_longterm_4', 'demo_longterm_5'],
        createdAt: '2026-12-08T02:12:00.000Z',
        updatedAt: '2026-12-08T02:12:00.000Z',
      },
      {
        id: 'demo-lt-r3',
        matterId: 'demo-lt-m1',
        categoryId: 'progress',
        title: '路线初稿：成都 → 康定 → 新都桥',
        content: '<p>把 8 天拆成四段，每天车程控制在 5 小时以内，傍晚到新都桥看日照金山。</p>',
        occurredAt: '2026-12-11T20:16:00.000Z',
        imageIds: ['demo_longterm_6'],
        createdAt: '2026-12-11T12:16:00.000Z',
        updatedAt: '2026-12-11T12:16:00.000Z',
      },
      {
        id: 'demo-lt-r4',
        matterId: 'demo-lt-m1',
        categoryId: 'expense',
        title: '租车比价：7 座 SUV 定下 468 / 天',
        content: '<p>对比四家平台，含全险与异地还车，8 天共 ¥3,744，比预算省下四百多。</p>',
        occurredAt: '2026-12-08T18:22:00.000Z',
        amount: 3744,
        imageIds: [],
        createdAt: '2026-12-08T10:22:00.000Z',
        updatedAt: '2026-12-08T10:22:00.000Z',
      },
      {
        id: 'demo-lt-r5',
        matterId: 'demo-lt-m1',
        categoryId: 'progress',
        title: '标出沿途加油站与修车点',
        content: '<p>用地图标了 9 个加油站和 4 个修车点，心里踏实多了。</p>',
        occurredAt: '2026-11-18T11:08:00.000Z',
        imageIds: ['demo_longterm_7'],
        createdAt: '2026-11-18T03:08:00.000Z',
        updatedAt: '2026-11-18T03:08:00.000Z',
      },
      {
        id: 'demo-lt-r6',
        matterId: 'demo-lt-m1',
        categoryId: 'route',
        title: '避开折多山堵车的小环线',
        content: '<p>查了最近三年路况，决定清晨六点前翻山，晚上住新都桥，第二天再往稻城走。</p>',
        occurredAt: '2026-11-21T11:08:00.000Z',
        imageIds: [],
        createdAt: '2026-11-21T03:08:00.000Z',
        updatedAt: '2026-11-21T03:08:00.000Z',
      },
      {
        id: 'demo-lt-r7',
        matterId: 'demo-lt-m2',
        categoryId: 'progress',
        title: '完成第一次 10 公里徒步拉练',
        content: '<p>第一次不间断走完 10 公里，中途只停了一次补水，耗时 1 小时 52 分。</p>',
        occurredAt: '2026-12-14T09:40:00.000Z',
        imageIds: ['demo_longterm_2'],
        createdAt: '2026-12-14T01:40:00.000Z',
        updatedAt: '2026-12-14T01:40:00.000Z',
      },
      {
        id: 'demo-lt-r8',
        matterId: 'demo-lt-m3',
        categoryId: 'achievement',
        title: '读完年度第 24 本书',
        content: '<p>最后一本是《置身事内》，把笔记整理成了三页，今年的阅读计划正式收尾。</p>',
        occurredAt: '2026-11-30T20:00:00.000Z',
        achievement: '全年 24 本全部读完',
        imageIds: ['demo_longterm_3'],
        createdAt: '2026-11-30T12:00:00.000Z',
        updatedAt: '2026-11-30T12:00:00.000Z',
      },
    ],
  },

  [STORAGE_KEYS.INVENTORY]: [
    {
      id: 'demo-i1',
      name: '机械键盘',
      imageUrls: ['demo_item_1'],
      purchaseDate: '2026-03-12',
      cost: 468,
      category: '数码',
      costViewMode: 'daily',
      notes: '每天用，算下来一天不到两块钱。',
      createdAt: '2026-03-12T12:00:00.000Z',
    },
    {
      id: 'demo-i2',
      name: '通勤背包',
      imageUrls: [],
      purchaseDate: '2026-06-08',
      cost: 329,
      category: '日用',
      costViewMode: 'monthly',
      createdAt: '2026-06-08T12:00:00.000Z',
    },
    {
      id: 'demo-i3',
      name: '降噪耳机',
      imageUrls: [],
      purchaseDate: '2026-09-20',
      cost: 899,
      category: '数码',
      costViewMode: 'monthly',
      notes: '通勤和写材料时都靠它。',
      createdAt: '2026-09-20T12:00:00.000Z',
    },
  ],
};
