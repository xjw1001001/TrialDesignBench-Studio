// A hint for rendering local controls. Only the server chooses the scorer.
type Version = '1' | '2'
let active: Version = '1'

export function setScoringVersion(version: Version) {
  active = version
}

export function scoringVersion(): Version {
  return active
}
