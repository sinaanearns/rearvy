package com.rearvy.android.service

import java.math.BigDecimal
import java.math.MathContext

private val calculationRequest = Regex(
    """(?:open|launch) (?:the )?calculator(?: app)?[, ]+(?:(?:and |then |and then )?(?:calculate|compute|evaluate|work out|do) )(.+)"""
)
private val arithmetic = Regex("""\s*(?:multiplied by|times|divided by|plus|minus|[+*/×÷−-]|\bx\b)\s*""")
private val tens = mapOf("fifty" to 50, "seventy" to 70, "eighty" to 80, "ninety" to 90)

private fun operand(token: String): BigDecimal? {
    val text = token.trim()
    if (Regex("""(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?""").matches(text)) {
        return text.replace(",", "").toBigDecimalOrNull()
    }
    val parts = text.split(" ")
    var value = 0
    for ((i, word) in parts.withIndex()) {
        if (word == "hundred" && i == 1 && value in 1..99) {
            value *= 100
            continue
        }
        if (word == "a" || word == "an") return null
        val n = spokenNumbers[word] ?: tens[word] ?: return null
        if (i > 0 && parts[i-1] != "hundred" &&
            !(value % 100 in 20..90 && value % 10 == 0 && n in 1..9)) return null
        value += n
    }
    return value.toBigDecimal()
}

// Never hand a transcript to a script evaluator or drive another app via accessibility.
internal fun parseCalculation(text: String): PhoneCommand.Calculate? {
    val expression = calculationRequest.matchEntire(text)?.groupValues?.get(1) ?: return null
    if (expression.length > 200) return null
    val normalized = expression.replace(Regex("""(?<=[a-z])-(?=[a-z])"""), " ")
        .replace(Regex("""(?<=\d)x(?=\d)"""), "*")
    val ops = arithmetic.findAll(normalized).map { it.value.trim() }.toList()
    if (ops.size !in 1..16) return null
    val numbers = arithmetic.split(normalized).map { operand(it) ?: return null }
    var sum = BigDecimal.ZERO
    var term = numbers.first()
    for ((i, op) in ops.withIndex()) {
        val next = numbers[i+1]
        when (op) {
            "times", "multiplied by", "×", "*", "x" -> term *= next
            "divided by", "÷", "/" -> {
                if (next.signum() == 0) return PhoneCommand.Calculate("Cannot divide by zero.")
                term = term.divide(next, MathContext.DECIMAL128)
            }
            else -> {
                sum += term
                term = if (op == "+" || op == "plus") next else -next
            }
        }
    }
    return PhoneCommand.Calculate((sum + term).round(MathContext.DECIMAL64).stripTrailingZeros().toPlainString())
}
