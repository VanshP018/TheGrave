/**
 * Interviewer-only notes for the DSA interview (plan-dsa-interview.md §3). They are never sent to the browser and
 * the model is told never to quote them. A problem is eligible for an interview only if it has an entry here.
 */
export interface Approach {
  idea: string;
  time: string;
  space: string;
}

export interface DsaNotes {
  bruteForce: Approach;
  optimal: Approach;
  alternatives?: string[];
  /** Escalating: a nudge, then the key idea, then the shape of the algorithm. Only when the candidate is stuck. */
  hints: [string, string, string];
  /** What a strong candidate brings up unprompted. */
  edgeCases: string[];
  /** Good clarifying questions and the answer the interviewer gives. */
  clarifications: { q: string; a: string }[];
  followUps: string[];
}

export const DSA_NOTES: Record<string, DsaNotes> = {
  'second-largest': {
    bruteForce: { idea: 'Sort, then scan from the end for the first value different from the maximum.', time: 'O(n log n)', space: 'O(1) to O(n)' },
    optimal: { idea: 'One pass keeping the largest and the second largest distinct values.', time: 'O(n)', space: 'O(1)' },
    alternatives: ['Build a set, remove the maximum, take the maximum again (O(n), O(n) space).'],
    hints: [
      'Do you need the whole array in order to answer this?',
      'Can you track just two values while scanning once?',
      'Keep first and second. A new value above first pushes first down to second; a value strictly between them replaces second. Equal values change nothing.',
    ],
    edgeCases: ['All elements equal (answer NONE)', 'n = 1', 'Duplicates of the maximum', 'Negative numbers and values near 1e9', 'Initialising with 0 instead of -infinity'],
    clarifications: [
      { q: 'Distinct means distinct values, right?', a: 'Yes: [5, 5, 3] has second largest 3.' },
      { q: 'Can the array be empty?', a: 'No, n is at least 1.' },
    ],
    followUps: ['What if you needed the k-th largest?', 'What if the values arrive as a stream?'],
  },
  'missing-number': {
    bruteForce: { idea: 'For each value 1..n check whether it appears (linear search), or sort and look for the gap.', time: 'O(n^2) or O(n log n)', space: 'O(1)' },
    optimal: { idea: 'Expected sum n(n+1)/2 minus the actual sum. XOR of 1..n against the input also works without overflow concerns.', time: 'O(n)', space: 'O(1)' },
    alternatives: ['Boolean seen array or hash set in O(n) space.'],
    hints: [
      'What do you know about the sum of 1..n?',
      'Compare the sum you expect with the sum you have.',
      'answer = n(n+1)/2 - sum(input). Mention the overflow risk for 32-bit ints, and XOR as an alternative.',
    ],
    edgeCases: ['n = 2', 'Missing number is 1 or n', 'Overflow of n(n+1)/2 in a 32-bit int at n = 2e5', 'Input given unsorted'],
    clarifications: [{ q: 'Is exactly one number missing?', a: 'Yes, always exactly one.' }],
    followUps: ['What if two numbers were missing?', 'What if the numbers can repeat?'],
  },
  'anagram-check': {
    bruteForce: { idea: 'Sort both strings and compare.', time: 'O(n log n)', space: 'O(n)' },
    optimal: { idea: 'Count letter frequencies (26 counters): increment for one string, decrement for the other, check all zero.', time: 'O(n)', space: 'O(1)' },
    hints: [
      'What property do two anagrams share?',
      'Can you compare the letter counts instead of the order?',
      'One array of 26 counters; early exit if the lengths differ.',
    ],
    edgeCases: ['Different lengths', 'Same string', 'Repeated letters with different counts (aab vs abb)', 'Single character'],
    clarifications: [
      { q: 'Only lowercase letters?', a: 'Yes.' },
      { q: 'Does case or whitespace matter?', a: 'No, the input is lowercase letters only.' },
    ],
    followUps: ['What if the strings were Unicode?', 'Group a list of words into anagram classes.'],
  },
  'max-subarray-sum': {
    bruteForce: { idea: 'Try every pair (i, j) and sum the range, or keep a running sum per i.', time: 'O(n^3) naive, O(n^2) with running sums', space: 'O(1)' },
    optimal: { idea: "Kadane's algorithm: best ending here = max(a[i], best ending here + a[i]); keep the global maximum.", time: 'O(n)', space: 'O(1)' },
    alternatives: ['Divide and conquer in O(n log n)', 'Prefix sums with a running minimum prefix'],
    hints: [
      'At each position, what are your choices for the best subarray that ends there?',
      'Is it ever worth extending a subarray whose sum so far is negative?',
      'Track the best sum ending at i and the best overall. Start from the first element, not zero.',
    ],
    edgeCases: ['All numbers negative (the answer is the largest single element)', 'n = 1', 'Sum exceeding 32 bits', 'Initialising the best to 0 instead of a[0]'],
    clarifications: [
      { q: 'Must the subarray be non-empty?', a: 'Yes.' },
      { q: 'Can values be negative?', a: 'Yes, in both directions.' },
    ],
    followUps: ['Return the indices of the best subarray too.', 'What if the array is circular?'],
  },
  'pair-sum-count': {
    bruteForce: { idea: 'Check all pairs i < j.', time: 'O(n^2)', space: 'O(1)' },
    optimal: { idea: 'One pass with a hash map of value counts: for each x add count[t - x], then record x.', time: 'O(n)', space: 'O(n)' },
    alternatives: ['Sort and two pointers, with care for runs of equal values (O(n log n), O(1) extra)'],
    hints: [
      'For a fixed element, what exactly would its partner have to be?',
      'How can you know how many earlier elements equal that partner in O(1)?',
      'Hash map of counts, updated after querying. Use a 64-bit answer.',
    ],
    edgeCases: ['Answer overflows 32 bits (all equal values)', 'x equals t - x (pairs of identical values)', 'Negative values and negative t', 'No pairs at all', 'Counting a pair twice, or an element with itself'],
    clarifications: [
      { q: 'Are pairs counted by index, so duplicates count separately?', a: 'Yes, by index.' },
      { q: 'Can I use the same element twice?', a: 'No, i < j.' },
    ],
    followUps: ['What if memory is limited?', 'Count triples that sum to t.'],
  },
  'longest-unique-substring': {
    bruteForce: { idea: 'Check every substring for repeats with a set.', time: 'O(n^2) to O(n^3)', space: 'O(1) (26 letters)' },
    optimal: { idea: 'Sliding window with last-seen index per character: when a repeat appears inside the window, move the left edge past its previous position.', time: 'O(n)', space: 'O(1)' },
    hints: [
      'If a window has no repeats, what happens when you add one more character?',
      'When a repeat shows up, how far must the left edge move?',
      'Store the last index of each letter; left = max(left, last[c] + 1).',
    ],
    edgeCases: ['All characters the same', 'All distinct', 'Length 1', 'Moving the left edge backwards (forgetting the max)', 'Repeat outside the current window'],
    clarifications: [
      { q: 'Substring or subsequence?', a: 'Substring: contiguous.' },
      { q: 'Only lowercase letters?', a: 'Yes.' },
    ],
    followUps: ['Return the substring itself.', 'At most k distinct characters instead of none repeating.'],
  },
  'balanced-brackets': {
    bruteForce: { idea: 'Repeatedly delete adjacent matching pairs "()", "[]", "{}" until nothing changes.', time: 'O(n^2)', space: 'O(n)' },
    optimal: { idea: 'A stack: push openers; on a closer the top must be its matching opener. At the end the stack must be empty.', time: 'O(n)', space: 'O(n)' },
    hints: [
      'What is the most recent unclosed bracket when you meet a closer?',
      'Which data structure gives you the most recent item first?',
      'Push openers, pop and compare on closers. Check for an empty stack on a closer and again at the end.',
    ],
    edgeCases: ['Closer first, such as ")"', 'Odd length', 'Leftover openers at the end', 'Interleaved types like "([)]"', 'Popping from an empty stack'],
    clarifications: [
      { q: 'Are there other characters in the string?', a: 'No, only the six bracket characters.' },
      { q: 'Is the empty string valid?', a: 'The input has at least one character.' },
    ],
    followUps: ['Return the length of the longest valid substring.', 'Minimum insertions to balance the string.'],
  },
  'merge-intervals': {
    bruteForce: { idea: 'Repeatedly merge any two overlapping intervals until none overlap.', time: 'O(n^2) or worse', space: 'O(n)' },
    optimal: { idea: 'Sort by start; sweep, extending the current interval when the next start is at most the current end, else emit it.', time: 'O(n log n)', space: 'O(n)' },
    hints: [
      'Does the order you look at intervals matter?',
      'If intervals are sorted by start, which single interval can the next one overlap with?',
      'Sort by l, keep a current [l, r], extend r = max(r, next r) while next l <= r.',
    ],
    edgeCases: ['Touching endpoints count as overlap ([1,3] and [3,5])', 'One interval contained in another', 'n = 1', 'Identical intervals', 'Using the next r instead of max(r, next r)', 'Unsorted input'],
    clarifications: [
      { q: 'Do intervals that share an endpoint merge?', a: 'Yes, they overlap.' },
      { q: 'Is the input sorted?', a: 'No.' },
    ],
    followUps: ['Insert one new interval into an already merged list.', 'Minimum number of meeting rooms.'],
  },
  'coin-change': {
    bruteForce: { idea: 'Recursion trying every coin at every step.', time: 'Exponential', space: 'O(amount) stack' },
    optimal: { idea: 'Bottom-up DP: dp[a] = 1 + min(dp[a - c]) over coins c <= a, with dp[0] = 0 and infinity for unreachable.', time: 'O(amount * n)', space: 'O(amount)' },
    alternatives: ['Memoised recursion with the same state', 'BFS over amounts'],
    hints: [
      'If you knew the answer for every smaller amount, how would you get this one?',
      'Greedy by the largest coin fails on some coin sets. What does that tell you?',
      'dp[a] = min over coins of dp[a - c] + 1. Use a sentinel larger than any answer and map it to -1.',
    ],
    edgeCases: ['amount = 0 (answer 0)', 'Unreachable amount (-1)', 'A coin larger than the amount', 'Greedy counterexample (coins 1, 3, 4 and amount 6)', 'Sentinel overflow when adding 1 to infinity'],
    clarifications: [
      { q: 'Unlimited coins of each type?', a: 'Yes.' },
      { q: 'Is greedy enough?', a: 'Let the candidate reason about it; coins are arbitrary.' },
    ],
    followUps: ['Count the number of ways to make the amount.', 'How would you reconstruct the coins used?'],
  },
  'next-greater-element': {
    bruteForce: { idea: 'For each element scan to the right until a larger one appears.', time: 'O(n^2)', space: 'O(1)' },
    optimal: { idea: 'Monotonic stack of indices with decreasing values: when a[i] exceeds the value at the top, that top\'s answer is a[i]; pop and repeat.', time: 'O(n)', space: 'O(n)' },
    alternatives: ['Scan right to left keeping a stack of candidates'],
    hints: [
      'Which elements are still waiting for an answer as you move right?',
      'When a big element arrives, how many waiting elements does it answer at once?',
      'Stack of waiting indices; pop while a[top] < a[i]. Everything left on the stack gets -1. Each element is pushed and popped once.',
    ],
    edgeCases: ['Strictly decreasing array (all -1)', 'Equal values (strictly greater is required)', 'n = 1', 'Last element is always -1', 'Why the loop is O(n) despite the nested while'],
    clarifications: [{ q: 'Strictly greater?', a: 'Yes, strictly.' }],
    followUps: ['Make the array circular.', 'Next smaller element to the left.'],
  },
  'edit-distance': {
    bruteForce: { idea: 'Recursion over the ends of both strings with three choices (insert, delete, replace).', time: 'O(3^(m+n))', space: 'O(m+n)' },
    optimal: { idea: 'DP table: dp[i][j] is the distance between the first i characters of s and the first j of t; equal characters copy the diagonal, otherwise 1 + min of the three neighbours.', time: 'O(m*n)', space: 'O(m*n), reducible to O(min(m,n))' },
    hints: [
      'What happens at the last character of each string?',
      'Define the answer for a pair of prefixes. What is the base case when one is empty?',
      'dp[i][0] = i, dp[0][j] = j, then the recurrence. Rolling rows cut the memory.',
    ],
    edgeCases: ['One string a prefix of the other', 'Identical strings (0)', 'Completely different strings', 'Off-by-one between string indices and dp indices', 'Length 1'],
    clarifications: [{ q: 'Are all three operations the same cost?', a: 'Yes, each costs 1.' }],
    followUps: ['Reduce the space.', 'Print the sequence of edits.'],
  },
  'subarray-sum-k': {
    bruteForce: { idea: 'Check every start and end, accumulating the sum.', time: 'O(n^2)', space: 'O(1)' },
    optimal: { idea: 'Prefix sums with a hash map of how many times each prefix sum has occurred: add count[prefix - k] for each position.', time: 'O(n)', space: 'O(n)' },
    hints: [
      'Negative values break the sliding window. What else gives you a range sum?',
      'A range sum is a difference of two prefix sums. For a fixed end, which start do you need?',
      'Map prefix -> count, seeded with {0: 1}. Use 64-bit sums.',
    ],
    edgeCases: ['Negative numbers', 'k = 0 with many zeros (answer grows quadratically)', 'Forgetting to seed the map with prefix 0', 'Sums overflow 32 bits', 'No valid streak'],
    clarifications: [
      { q: 'Can values be negative or zero?', a: 'Yes.' },
      { q: 'Do streaks with the same total on different days count separately?', a: 'Yes, by position.' },
    ],
    followUps: ['Return the longest such subarray.', 'What if all values were positive? Is there an O(1) space method?'],
  },
  'top-k-frequent': {
    bruteForce: { idea: 'Count with a map, sort all distinct values by (count desc, id asc), take k.', time: 'O(n + d log d)', space: 'O(d)' },
    optimal: { idea: 'Count with a hash map; keep a size-k heap, or bucket by frequency, then break ties by id.', time: 'O(n + d log k) or O(n + d)', space: 'O(d)' },
    hints: [
      'What do you need to know about each song before you can rank them?',
      'You only need k results. Do you need to fully sort all d songs?',
      'Hash map of counts, then a heap of size k or a sort with the (count desc, id asc) comparator. Be exact about the tie-break.',
    ],
    edgeCases: ['Ties in play count (smaller ID first)', 'k equals the number of distinct songs', 'All songs distinct', 'Comparator sign mistakes', 'Large IDs'],
    clarifications: [{ q: 'How are ties broken?', a: 'Smaller ID first.' }],
    followUps: ['What if the log is a stream and does not fit in memory?', 'Approximate counting.'],
  },
  'product-except-self': {
    bruteForce: { idea: 'For each position multiply all the other elements.', time: 'O(n^2)', space: 'O(1)' },
    optimal: { idea: 'Prefix and suffix products modulo p: answer[i] = prefix[i-1] * suffix[i+1], with no division.', time: 'O(n)', space: 'O(n), or O(1) extra by reusing the output array' },
    alternatives: ['Total product times a modular inverse, which fails when an element is 0 or divisible by the modulus'],
    hints: [
      'Dividing the total by a[i] breaks in one common case. Which one?',
      'What do the elements to the left of i multiply to? And to the right?',
      'Build prefix products left to right, then sweep from the right with a running suffix. Reduce modulo 1e9+7 and normalise negatives.',
    ],
    edgeCases: ['One zero (only its own position is non-zero)', 'Two or more zeros (everything is 0)', 'Negative values and the modulo of a negative number', 'n = 1 (empty product is 1)', '64-bit overflow before the modulo'],
    clarifications: [
      { q: 'Is the answer modulo something?', a: 'Yes, 1,000,000,007, printed in [0, mod).' },
      { q: 'Can I divide?', a: 'You may, but think about zeros first.' },
    ],
    followUps: ['Use O(1) extra space.', 'What if the modulus were not prime?'],
  },
  'sliding-window-max': {
    bruteForce: { idea: 'Scan each window of size k for its maximum.', time: 'O(n*k)', space: 'O(1)' },
    optimal: { idea: 'Monotonic deque of indices with decreasing values: pop the back while smaller than the new element, pop the front when it leaves the window; the front is the maximum.', time: 'O(n)', space: 'O(k)' },
    alternatives: ['Max-heap with lazy deletion in O(n log n)', 'Sparse table or the block-prefix/suffix trick'],
    hints: [
      'When a new element is larger than an older one in the window, does the older one still matter?',
      'Which elements could ever become a window maximum?',
      'Keep a deque of indices with decreasing values. Pop the front once its index is at most i - k.',
    ],
    edgeCases: ['k = 1', 'k = n', 'Strictly increasing or decreasing arrays', 'Equal values', 'Forgetting to expire the front index', 'Output has n - k + 1 values'],
    clarifications: [{ q: 'Do windows overlap by sliding one step?', a: 'Yes, one position at a time.' }],
    followUps: ['Sliding window minimum at the same time.', 'Why is the deque O(n) in total?'],
  },
  'largest-rectangle': {
    bruteForce: { idea: 'For each bar expand left and right while the heights are at least its own.', time: 'O(n^2)', space: 'O(1)' },
    optimal: { idea: 'Monotonic stack of increasing heights: when a lower bar arrives, pop and compute the area using the popped height and the span between the new top and the current index. A sentinel 0 flushes the stack.', time: 'O(n)', space: 'O(n)' },
    alternatives: ['Divide and conquer around the minimum with a segment tree (O(n log n))', 'Precompute nearest smaller on each side'],
    hints: [
      'For a fixed bar as the shortest one, how far can the rectangle extend?',
      'Can you find the nearest smaller bar on each side for every bar in O(n) total?',
      'Stack of indices with increasing heights; on a smaller bar, pop and compute width from the new top. Append a 0 at the end.',
    ],
    edgeCases: ['All bars equal', 'Strictly increasing or decreasing heights', 'A bar of height 0', 'Single bar', 'Area exceeds 32 bits (1e9 * 2e5)', 'Width off by one after a pop with an empty stack'],
    clarifications: [{ q: 'Is every bar width 1?', a: 'Yes.' }],
    followUps: ['Largest rectangle of 1s in a binary matrix.', 'How would you reason about correctness of the pop condition?'],
  },
};
