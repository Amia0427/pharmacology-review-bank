# 药理学题库医学事实审查记录

- 审查时间（UTC）: 2026-12-28 03:27
- 审查范围: `data/chapters/00.json`–`42.json`、`data/mock_exams.json`、`compendiums/`、生成的章节 Markdown 与 JSONL。
- 审查方式: 三个智能体分区复核（00–14、15–30、31–42及模拟卷/汇编），主代理进行跨文件回链、答案一致性、风险断言和权威来源核对。

## 结论分级

结构校验已通过，但结构通过不等于医学事实逐题通过。

### 已修订的确定性问题

- `rev-01-016`：将 `pD₂=-lg K_D` 改为效价强度参数 `pD₂=-lg EC₅₀`，并区分亲和力参数 `pK_D`。
- `rev-03` 知识点：静脉给药直接进入体循环，不列入吸收速度排序。
- `rev-05-021`：毒扁豆碱改为需临床评估和监测的选择。
- `rev-06-012/016`：保留经典剂量-受体模型，明确低剂量多巴胺不用于预防或治疗急性肾损伤。
- `rev-15-009`：呋塞米的肾血流动力学效应不再表述为治疗急性肾损伤本身。
- `rev-22-004`：氟氢可的松改为盐皮质激素替代治疗题，纠正“只作外用”。
- `rev-30-019`：普通肝素给药途径改为静脉或皮下注射。
- `rev-32-014/025`：第三代头孢抗菌谱改为按具体品种限定，删除整代泛化。
- `rev-33-004`：补充现行 IDSA/SHEA 口径，说明非达霉素优先、口服万古霉素为可接受方案。
- `rev-33-010`：删除泰利霉素“无交叉耐药”和“抗肿瘤作用”等无依据绝对表述。
- `rev-34-007`：题干加入“阿米卡星敏感”，避免从其他氨基糖苷耐药推断阿米卡星必然有效。
- `rev-38-001`：限定为隐球菌脑膜炎巩固治疗阶段，区分诱导、巩固与维持。
- `rev-40-003/004/005`：删除青蒿素类“孕妇一律禁用”的无条件表述。
- `rev-41-014`：删除吉非替尼当前无条件一线首选的含义，提示核对最新指南。
- `rev-42-003`：保留传统亚硝酸盐方案考点，同时加入羟钴胺和亚硝酸盐风险边界。

### 保留但标注课程口径或临床差异

吗啡用于心源性哮喘、地高辛与钙剂、地高辛用于室上速、抗疟药妊娠期选药、氟康唑在真菌性脑膜炎中的阶段性定位，不能脱离适应证、病情和指南版本作绝对结论。苯妥英相关巨幼细胞贫血的叶酸补充已改为病因评估、个体化补充并监测血药浓度。

### 未完成事项

仍未完成580道题逐条对照最新临床指南与药品说明书的人工医学事实审查。结构化原始题库 `../structured/` 与原始讲义未修改。

## 外部核验来源与关键词

- IDSA/SHEA 2021 Clostridioides difficile focused update，关键词 `fidaxomicin`, `oral vancomycin`。
- KDIGO Acute Kidney Injury guideline，关键词 `low-dose dopamine`, `diuretics`, `acute kidney injury`。
- WHO Guidelines for malaria 与 CDC malaria clinical guidance，关键词 `pregnancy`, `artesunate`, `primaquine G6PD`。
- DailyMed fludrocortisone acetate label，关键词 `mineralocorticoid replacement`, `oral tablet`, `Addison`。
- NCI Non-Small Cell Lung Cancer Treatment PDQ，关键词 `EGFR`, `osimertinib`, `gefitinib`。

## 实际验收

- `python ..\tools\verify_review_bank.py --review-dir . --no-report`
  - 结果：`chapters=43`, `questions=580`, `errors=0`, `warnings=0`, `privacy_hits=0`。
- `python ..\tools\verify_bank.py --root ..`
  - 结果：14项通过，0警告，0失败，原始 `chapters/` 未修改。
- `python ..\tools\build_review_bank.py --review-dir .`
  - 结果：43/43章、580题、2套模拟卷成功重建。
