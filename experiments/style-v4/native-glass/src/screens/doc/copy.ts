// Screen-local copy that content.ts does not carry yet (the file conversations and the
// paper's body text). Same voice as experiments/style-v3/content.md; kept here, not inline.

export const notesConversation = {
  source: '缩放因子能不能学出来？',
  question: '如果让模型自己学这个缩放，会不会更好？',
  answer: [
    '可以。把固定的 $1/\\sqrt{d_k}$ 换成一个可学习的标量 α，和 q、k 的投影一起训练；α 只改 softmax 的尺度，不改变排序。',
    '初始化仍是 $1/\\sqrt{d_k}$，一开始就复现原来的缩放。代价是 α 可能变大到让 softmax 重新饱和，常见做法是按头初始化，或给 α 加约束。',
  ],
} as const

export const paperConversation = {
  question: '这句话里的 "extremely small gradients" 是怎么来的？',
  answer: [
    '点积的方差随 $d_k$ 线性增长，logits 的幅度也跟着变大。softmax 的输入一大，指数项就把其他位置压到接近 0，输出接近 one-hot。',
    '这时梯度里会出现 $p_i(1-p_i)$ 这样的因子；p 接近 0 或 1 时它都趋于 0，所以梯度极小。',
  ],
} as const

// The paper's two-column body. Placeholder paragraphs in the paper's voice; the abstract and
// the selected sentence are the ones content.md fixes.
export const paperBody = {
  left: [
    'The input consists of queries and keys of dimension d_k, and values of dimension d_v. We compute the dot products of the query with all keys, divide each by √d_k, and apply a softmax function to obtain the weights on the values.',
    'In practice, we compute the attention function on a set of queries simultaneously, packed together into a matrix Q. The keys and values are also packed together into matrices K and V. The matrix of outputs is computed as Attention(Q, K, V) = softmax(QKᵀ / √d_k) V.',
    'Recurrent models typically factor computation along the symbol positions of the input and output sequences. Aligning the positions to steps in computation time, they generate a sequence of hidden states as a function of the previous hidden state.',
    'We employ residual connections around each sub-layer, followed by layer normalization. All sub-layers and embedding layers produce outputs of dimension d_model = 512.',
  ],
  right: [
    'The two most commonly used attention functions are additive attention, and dot-product (multiplicative) attention. Dot-product attention is identical to our algorithm, except for the scaling factor of 1/√d_k. Additive attention computes the compatibility function using a feed-forward network with a single hidden layer.',
    'While the two are similar in theoretical complexity, dot-product attention is much faster and more space-efficient in practice, since it can be implemented using highly optimized matrix multiplication code. For small values of d_k the two mechanisms perform similarly, but additive attention outperforms dot-product attention without scaling for larger values of d_k.',
  ],
  multiHead: [
    'Instead of performing a single attention function with d_model-dimensional keys, values and queries, it is beneficial to linearly project the queries, keys and values h times with different, learned linear projections.',
    'On each of these projected versions we then perform the attention function in parallel, yielding d_v-dimensional output values. These are concatenated and once again projected, resulting in the final values. We employ h = 8 parallel attention layers, or heads.',
  ],
} as const
