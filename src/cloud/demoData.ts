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

  [STORAGE_KEYS.QUOTES]: [
    {
      id: 'demo-q1',
      content: '生活不是等待暴风雨过去，而是学会在雨中跳舞。',
      author: '维维安·格林',
      createdAt: '2026-11-02T10:30:00.000Z',
      tags: ['生活', '励志'],
    },
    {
      id: 'demo-q2',
      content: '读书的意义，大概就是用生活所感去读书，用读书所得去生活。',
      author: '杨绛',
      createdAt: '2026-11-18T14:20:00.000Z',
      tags: ['阅读'],
    },
    {
      id: 'demo-q3',
      content: '愿你出走半生，归来仍是少年。',
      author: '孙光曼',
      createdAt: '2026-12-01T09:15:00.000Z',
      tags: ['成长'],
    },
  ],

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
    },
    {
      id: 'demo-m2',
      content: '<p>天气转凉，走路时觉得风有点硬。</p>',
      mood: 'neutral',
      createdAt: '2026-12-03T19:40:00.000Z',
    },
    {
      id: 'demo-m3',
      content: '<p>忙了一整天，还是有一件事没做完，心里有点堵。</p>',
      mood: 'sad',
      createdAt: '2026-12-04T22:05:00.000Z',
    },
    {
      id: 'demo-m4',
      content: '<p>晚上和老朋友通了个电话，聊到以前的事，笑了很久。</p>',
      mood: 'happy',
      createdAt: '2026-12-05T20:30:00.000Z',
    },
  ],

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
