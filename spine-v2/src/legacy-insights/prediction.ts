// Legacy core preserved from 9087(2).zip: workers/src/routes/predictions.ts.
export interface AssessmentInput {
  overall_score?: number | null
  risk_level?: string | null
}
export interface ExerciseInput { completion_rate?: number | null }
export interface EducationInput { completed?: boolean | number | string | null }

/** Prepare user-owned inputs first: latest 10 assessments, latest 20 exercises, and all education records. */
export function calculatePrediction(assessments: readonly AssessmentInput[], exercises: readonly ExerciseInput[], education: readonly EducationInput[]) {
  // 当前风险等级
  const currentRisk = assessments[0]?.risk_level || 'medium'
  const currentScore = assessments[0]?.overall_score || 70

  // 计算评分趋势
  let scoreTrend = 'stable'
  if (assessments.length >= 2) {
    const recentAvg = assessments.slice(0, 3).reduce((sum, a) => sum + (a.overall_score || 0), 0) / Math.min(assessments.length, 3)
    const olderAvg = assessments.slice(-3).reduce((sum, a) => sum + (a.overall_score || 0), 0) / Math.min(assessments.length, 3)
    if (recentAvg > olderAvg + 3) scoreTrend = 'improving'
    else if (recentAvg < olderAvg - 3) scoreTrend = 'declining'
  }

  // 计算运动依从性
  const exerciseFrequency = exercises.length
  const avgCompletion = exercises.length > 0
    ? exercises.reduce((sum, e) => sum + (e.completion_rate || 0), 0) / exercises.length
    : 0

  // 计算学习进度
  const completedEducation = education.filter(e => e.completed).length
  const totalEducation = education.length

  // 预测未来4周的评分
  const weeklyPredictions = []
  let predictedScore = currentScore
  const weeklyImprovement = scoreTrend === 'improving' ? 2.5 : scoreTrend === 'declining' ? -1 : 0.5

  for (let week = 1; week <= 4; week++) {
    predictedScore = Math.min(100, Math.max(0, predictedScore + weeklyImprovement + (avgCompletion > 80 ? 1 : 0)))
    weeklyPredictions.push({
      week,
      score: Math.round(predictedScore),
      risk: predictedScore >= 80 ? 'low' : predictedScore >= 60 ? 'medium' : 'high'
    })
  }

  // 预测未来风险等级
  const predictedRisk = predictedScore >= 80 ? 'low' : predictedScore >= 60 ? 'medium' : 'high'

  // 置信度计算
  const confidence = Math.min(95, 50 + assessments.length * 5 + exercises.length * 2)

  // 行为影响分析
  const behaviorImpact = [
    {
      behavior: '规律运动',
      impact: `+${Math.round(avgCompletion * 0.1)}分`,
      description: exerciseFrequency >= 5 ? '运动频率良好，继续保持' : '建议增加运动频率',
      priority: exerciseFrequency >= 5 ? 'medium' : 'high',
      score: avgCompletion
    },
    {
      behavior: '健康学习',
      impact: `+${completedEducation * 2}分`,
      description: completedEducation > 0 ? '已完成健康知识学习' : '建议学习体态健康知识',
      priority: completedEducation > 0 ? 'low' : 'medium',
      score: totalEducation > 0 ? (completedEducation / totalEducation) * 100 : 0
    },
    {
      behavior: '定期检测',
      impact: `+${assessments.length}分`,
      description: assessments.length >= 3 ? '检测频率良好' : '建议定期进行体态检测',
      priority: assessments.length >= 3 ? 'low' : 'high',
      score: Math.min(100, assessments.length * 20)
    }
  ]

  // 调整建议
  const adjustments = []
  if (avgCompletion < 80) {
    adjustments.push({
      type: 'increase',
      suggestion: '提高运动完成度至80%以上',
      expectedImpact: '加速体态改善'
    })
  }
  if (exerciseFrequency < 5) {
    adjustments.push({
      type: 'add',
      suggestion: `增加每周运动次数（当前${exerciseFrequency}次，建议5次）`,
      expectedImpact: '增强矫正效果'
    })
  }
  if (completedEducation === 0) {
    adjustments.push({
      type: 'add',
      suggestion: '完成至少1个健康教育课程',
      expectedImpact: '提升健康意识'
    })
  }
  adjustments.push({
    type: 'monitor',
    suggestion: '持续监测体态变化，每周至少检测1次',
    expectedImpact: '及时发现问题'
  })

  return {
    riskTrend: {
      current: currentRisk,
      predicted: predictedRisk,
      confidence,
      timeframe: '4周后',
      factors: [
        { name: '运动频率', impact: exerciseFrequency >= 5 ? 'positive' : 'negative', score: Math.min(100, exerciseFrequency * 20) },
        { name: '完成度', impact: avgCompletion >= 80 ? 'positive' : 'negative', score: Math.round(avgCompletion) },
        { name: '学习进度', impact: completedEducation > 0 ? 'positive' : 'negative', score: totalEducation > 0 ? Math.round((completedEducation / totalEducation) * 100) : 0 }
      ]
    },
    futureForcast: weeklyPredictions,
    behaviorImpact,
    adjustments,
    confidence,
    scoreTrend,
    currentScore
  }
}

export function calculateTrend(assessments: readonly AssessmentInput[]) {
  if (assessments.length < 2) {
    return { direction: 'stable', change: 0, message: '数据不足，继续检测以获得趋势分析' }
  }

  const latest = assessments[0]?.overall_score || 0
  const oldest = assessments[assessments.length - 1]?.overall_score || 0
  const change = latest - oldest

  let direction = 'stable'
  let message = '体态状况保持稳定'

  if (change > 5) {
    direction = 'improving'
    message = `体态持续改善，评分提升${change}分`
  } else if (change < -5) {
    direction = 'declining'
    message = `体态需要关注，评分下降${Math.abs(change)}分`
  }

  return { direction, change, message }
}

