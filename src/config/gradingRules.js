export const ATTENDANCE_DRP_THRESHOLD = 40
export const ATTENDANCE_FA_THRESHOLD  = 40

export const CLASS_TYPE = {
  NON_LAB: 'non_lab',
  LAB:     'lab',
}

export const PERIOD = {
  MIDTERM: 'midterm',
  FINAL:   'final',
}

export const TRANSMUTATION_BASE      = 50
export const TRANSMUTATION_MAX_SCORE = 50

export const INCENTIVE_POINTS_DEFAULT = 0

export const EQUIVALENT_GRADE_TABLE = [
  { minPoints: 99,  maxPoints: 100, equivalent: 1.00 },
  { minPoints: 96,  maxPoints: 98,  equivalent: 1.25 },
  { minPoints: 93,  maxPoints: 95,  equivalent: 1.50 },
  { minPoints: 90,  maxPoints: 92,  equivalent: 1.75 },
  { minPoints: 87,  maxPoints: 89,  equivalent: 2.00 },
  { minPoints: 84,  maxPoints: 86,  equivalent: 2.25 },
  { minPoints: 81,  maxPoints: 83,  equivalent: 2.50 },
  { minPoints: 78,  maxPoints: 80,  equivalent: 2.75 },
  { minPoints: 75,  maxPoints: 77,  equivalent: 3.00 },
  { minPoints: 74,  maxPoints: 74,  equivalent: 3.00 },
  { minPoints: 0,   maxPoints: 73,  equivalent: 5.00 },
]

export const NON_LAB_COMPONENTS = ['attendance', 'quizzes', 'activities', 'recitation', 'major_exam']
export const LAB_COMPONENTS     = ['attendance', 'quizzes', 'activities', 'recitation', 'laboratory', 'major_exam']
