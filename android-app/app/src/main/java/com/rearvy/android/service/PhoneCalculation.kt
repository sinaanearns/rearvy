package com.rearvy.android.service

import java.math.BigDecimal
import java.math.MathContext
import java.math.RoundingMode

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

private const val RATE = """(\d{1,3}|[a-z]+(?: [a-z]+)?) *(?:percent|%)"""
private val priceAdjustment = Regex(
    """,? then apply (?:a )?$RATE discount,? (?:and )?then (?:add )?$RATE tax$"""
)

// Never hand a transcript to a script evaluator or drive another app via accessibility.
internal fun parseCalculation(text: String): PhoneCommand.Calculate? {
    val expression = calculationRequest.matchEntire(text)?.groupValues?.get(1) ?: return null
    if (expression.length > 200) return null
    val normalized = expression.replace(Regex("""(?<=[a-z])-(?=[a-z])"""), " ")
        .replace(Regex("""(?<=\d)x(?=\d)"""), "*")
    val adjustment = priceAdjustment.find(normalized)
    val base = adjustment?.let { normalized.take(it.range.first) } ?: normalized
    val ops = arithmetic.findAll(base).map { it.value.trim() }.toList()
    if (ops.size !in 1..16) return null
    val numbers = arithmetic.split(base).map { operand(it) ?: return null }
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
    val subtotal = sum + term
    if (adjustment != null) {
        val (discount, tax) = adjustment.groupValues.drop(1).map {
            operand(it)?.toInt()?.takeIf { rate -> rate in 0..100 } ?: return null
        }
        // Match bill splitting by rounding only the final amount to cents.
        val total = subtotal * (100 - discount).toBigDecimal() * (100 + tax).toBigDecimal()
        return PhoneCommand.Calculate(total.movePointLeft(4).setScale(2, RoundingMode.HALF_UP).toPlainString())
    }
    return PhoneCommand.Calculate(subtotal.round(MathContext.DECIMAL64).stripTrailingZeros().toPlainString())
}
