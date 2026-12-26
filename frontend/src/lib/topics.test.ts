import { describe, it, expect } from 'vitest'
import { filterTopics, topicName } from './topics'

const GROUPS = [
  { name: 'Physics', topics: [{ id: 'optics', name: 'Optics', description: 'Light and lasers.' }, { id: 'qs', name: 'Quantum science', description: 'Qubits.' }] },
  { name: 'Mathematics', topics: [{ id: 'algebra', name: 'Algebra', description: 'Rings.' }] },
]
const ids = (q: string) => filterTopics(GROUPS, q).flatMap((g) => g.topics!.map((t) => t.id))

describe('filterTopics', () => {
  it('gives everything for an empty search', () => {
    expect(ids('  ')).toEqual(['optics', 'qs', 'algebra'])
  })
  it('matches names, descriptions and groups, whatever the capitals', () => {
    expect(ids('OPT')).toEqual(['optics'])
    expect(ids('lasers')).toEqual(['optics'])
    expect(ids('physics')).toEqual(['optics', 'qs'])
  })
  it('needs every word, and drops groups with nothing left', () => {
    expect(ids('physics qubits')).toEqual(['qs'])
    expect(filterTopics(GROUPS, 'algebra').map((g) => g.name)).toEqual(['Mathematics'])
  })
})

describe('topicName', () => {
  it('names a topic, or gives an id the list does not hold', () => {
    expect(topicName(GROUPS, 'qs')).toBe('Quantum science')
    expect(topicName(GROUPS, 'gone')).toBe('gone')
  })
})
