import { listErrorSubject } from '../errorSubject';
import { ValidationError } from '../../constants';

describe('listErrorSubject', () => {
  const subjectOf = listErrorSubject({
    rowKey: index => ['first', 'second'][index],
    distractors: () => [{ id: 'distractor', content: '' }],
  });

  it('gives the prompt its error', () => {
    expect(subjectOf({ code: ValidationError.PROMPT_REQUIRED })).toEqual(['prompt']);
  });

  it('gives a row, by its key, the faults it is named by index', () => {
    expect(subjectOf({ code: ValidationError.REPEATED_PAIR, index: 1 })).toEqual([
      'answers',
      'second',
    ]);
    expect(
      subjectOf({ code: ValidationError.DUPLICATE_MATCH_CONTENT, index: 0, text: 'a' }),
    ).toEqual(['answers', 'first']);
  });

  it('gives the rows as a whole the errors about their number', () => {
    expect(subjectOf({ code: ValidationError.TOO_FEW_PAIRS })).toEqual(['answers']);
  });

  it('gives the distractors a repeated distractor', () => {
    expect(subjectOf({ code: ValidationError.DUPLICATE_DISTRACTOR_CONTENT, text: 'a' })).toEqual([
      'distractors',
    ]);
  });

  it('gives a blank distractor to the distractors', () => {
    expect(subjectOf({ code: ValidationError.EMPTY_CHOICE_CONTENT, id: 'distractor' })).toEqual([
      'distractors',
    ]);
  });

  it('gives a blank row item to the rows as a whole, as its id cannot name its row', () => {
    expect(subjectOf({ code: ValidationError.EMPTY_CHOICE_CONTENT, id: 'item' })).toEqual([
      'answers',
    ]);
  });
});
