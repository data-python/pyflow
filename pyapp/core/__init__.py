'''地基：删掉 samples 之后这一层还得能跑。

依赖方向只能 samples → core，反向引用一律拒绝（scripts/check-layers.mjs 兜底）。
'''
