package com.rearvy.android.ui.screens

import android.util.Log
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.core.content.FileProvider
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.BuildConfig
import com.rearvy.android.RearvyApplication
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.util.staffingResult
import com.rearvy.android.viewmodel.AppUiState
import com.rearvy.android.viewmodel.ChatViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.util.UUID

/** Requires local Firebase emulators and the full local Rearvy web server. */
class ManpowerChatTest {
    @get:Rule val ui = createComposeRule()

    @Test fun tenWorkflows() {
        assumeTrue(BuildConfig.LOCAL_AUTH && BuildConfig.EMULATOR_API_PORT != 0)
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as RearvyApplication
        val container = app.container
        val account = runBlocking {
            container.authManager.signUpWithEmail("Demo", "qa-"+UUID.randomUUID()+"@example.test", UUID.randomUUID().toString()).getOrThrow()
        }
        val vm = ChatViewModel(container)
        val client = "Sample"
        ui.setContent {
            RearvyTheme {
                ChatScreen(AppUiState(user=account,baseUrl=container.configStore.baseUrl.value),vm.uiState.collectAsState().value,vm,{})
            }
        }

        fun file(name:String, content:String) = File(app.cacheDir,"motion/"+name).let {
            it.parentFile?.mkdirs()
            it.writeText(content)
            FileProvider.getUriForFile(app,app.packageName+".motion",it)
        }
        fun response(before:Int):JsonObject {
            ui.waitUntil(120000) {
                val state=vm.uiState.value
                check(state.errorMessage==null) { "Request failed: "+state.errorMessage }
                !state.isStreaming && state.messages.size>before
            }
            val message=vm.uiState.value.messages.last().text
            val id=checkNotNull(staffingResult(message)) { "Expected protected reply. Received "+message.take(110) }
            val report=runBlocking {
                container.apiClient.postJson<JsonObject>("/api/manpower",buildJsonObject {
                    put("id",id)
                    put("action","result")
                })
            }
            val label=report.getValue("text").jsonPrimitive.content.lineSequence().first().take(45)
            Log.i("StaffingTest","Chat response: "+label)
            ui.waitUntil(60000) { ui.onAllNodesWithText(label,substring=true,useUnmergedTree=true).fetchSemanticsNodes().isNotEmpty() }
            return report
        }
        fun request(text:String, files:List<android.net.Uri> = emptyList()): JsonObject {
            val before=vm.uiState.value.messages.size
            ui.onNode(hasSetTextAction()).performTextReplacement(if (text.startsWith("/")) text else "/manpower "+text)
            if(files.isNotEmpty()){
                ui.runOnIdle { vm.attachFiles(app, files) }
                ui.waitUntil(20000) { vm.uiState.value.attachedFile!=null }
            }
            ui.onNodeWithContentDescription("Send message").performClick()
            val preview=response(before)
            if(preview["confirm"]?.jsonPrimitive?.boolean!=true)return preview
            val count=vm.uiState.value.messages.size
            val reviewId = checkNotNull(staffingResult(vm.uiState.value.messages.last().text))
            val button = hasTestTag("staffing-confirm-$reviewId") and hasText("Confirm changes")
            ui.waitUntil(30000) { ui.onAllNodes(button).fetchSemanticsNodes().isNotEmpty() }
            ui.onNode(button).performClick()
            val result=response(count)
            ui.onNode(button).assertDoesNotExist()
            assertFalse(result.getValue("confirm").jsonPrimitive.boolean)
            return result
        }
        fun JsonObject.grid()=getValue("grid").jsonArray.map { it.jsonObject }
        fun JsonObject.value(field:String)=getValue(field).jsonPrimitive.content
        fun JsonObject.id()=grid().first().value("id")
        fun save(kind:String,name:String,fields:String)=request("""{"op":"save","data":{"client":"$client","kind":"$kind","name":"$name",$fields}}""")
        fun pass(i:Int){Log.i("StaffingTest","PASS "+i)}

        val vacancy=request("Read demand letter for client Sample",listOf(file("letter.txt",
            "Demand letter\nClient: Sample\nRole: Electrician\nHeadcount: 20\nLocation: Dubai\nStart: 2027-03-01\nRequirements: Wiring\nTerms: 8 hours per day")))
        val job=vacancy.id()
        assertEquals("20",vacancy.grid().first().value("headcount"))
        assertTrue(vacancy.toString().contains("rate"))
        pass(1)
        val csv="name,skills,available,email\nRavi,Wiring,yes,ravi@example.test\nBen,Wiring,no,ben@example.test\nSam,Testing,yes,sam@example.test"
        val imported=request("Import CVs for client Sample",listOf(file("roster.csv",csv),file("repeat.csv",csv)))
        val (a,b,c)=imported.grid().take(3).map{it.value("id")}
        assertTrue(imported.value("text").contains("3 skipped"))
        pass(2)
        val match=request("""{"op":"match","job":"$job","skills":["Wiring"]}""")
        assertTrue(match.value("text").contains("1 available"))
        assertTrue(match.grid().any{it.value("availability")=="Unavailable"})
        pass(3)
        val group=request("""{"op":"interviews","job":"$job","candidates":["$a","$b","$c"],"at":"2027-02-20T10:00:00+04:00"}""")
        assertEquals(3,group.grid().size)
        assertTrue(group.value("text").contains("Draft invitation"))
        pass(4)
        val submission=save("submission","Shortlist",""""job":"$job","candidates":["$a","$c"]""")
        assertTrue(submission.value("pdf").contains("Ravi"))
        assertFalse(submission.value("pdf").contains("@"))
        assertFalse(submission.value("pdf").contains("Ben"))
        pass(5)
        save("document","Passport",""""candidate":"$a","type":"passport","status":"received","expires":"2023-01-01"""".trim())
        val docs=request("""{"op":"documents","checklist":["passport","visa"]}""")
        assertTrue(docs.grid().any{it.value("status")=="Expired"})
        assertTrue(docs.grid().any{it.value("status")=="Missing"})
        pass(6)
        val placed=request("""{"op":"place","job":"$job","name":"Ravi","status":"Deployed","on":"2027-03-01"}""")
        assertEquals(a,placed.grid().first().value("candidate"))
        assertEquals("Deployed",placed.grid().first().value("status"))
        pass(7)
        val quote=request("""{"op":"quote","client":"Sample","workers":20,"days":2,"rate":100,"cost":80,"currency":"AED"}""")
        assertTrue(quote.value("text").contains("Gross profit 800"))
        assertTrue(quote.value("pdf").contains("4000"))
        assertFalse(quote.value("pdf").contains("profit"))
        pass(8)
        save("shift","Night",""""start":"2027-03-01T21:00:00+04:00","end":"2027-03-02T05:00:00+04:00","required":4,"workers":["$a","$c"]""")
        save("shift","Other",""""start":"2027-03-02T01:00:00+04:00","end":"2027-03-02T06:00:00+04:00","required":1,"workers":["$c"]""")
        val shifts=request("""{"op":"coverage","on":"2027-03-02"}""")
        assertTrue(shifts.grid().any{it.value("shortage")=="2" && it.value("overlap")==c})
        pass(9)
        for(i in 1..5) {
            val hours=if(i==5) 5 else 20
            save("time","Shift $i",""""candidate":"$a","on":"2027-03-0$i","hours":$hours,"approved":true,"disputed":${i==5}""")
        }
        val bill=request("""{"op":"bill","client":"Sample","from":"2027-03-01","to":"2027-03-31","rate":25,"currency":"AED"}""")
        assertTrue(bill.value("pdf").contains("2000.00"))
        assertTrue(bill.grid().any{it.value("state")=="Disputed" && it.value("hours")=="5"})
        pass(10)
        assertTrue(request("sync now").value("text").contains("connected account"))
        val lead = request("/estate lead Mira | rent | AED 95000 | Business Bay | 1").id()
        val listing = request("/estate property Bay One | rent | AED 90000 | apartment | Business Bay | Dubai | UAE | 1").id()
        assertEquals(listing, request("/estate match $lead").id())
        request("/estate viewing $lead $listing 2035-01-06T14:00:00+04:00 30 Asia/Dubai")
        assertEquals(3, request("/estate list").grid().size)
        pass(11)
        val po = request("/commercial purchase BOLT 20 AED 10 from Gulf Supply").id()
        request("/commercial receive BOLT $po")
        val tradeQuote = request("/commercial quote BOLT 5 AED 16 to City Works").id()
        assertTrue(request("/commercial sell BOLT $tradeQuote").value("pdf").contains("80.00"))
        request("/commercial paid BOLT $tradeQuote")
        assertTrue(request("/commercial stock BOLT").value("text").contains("15 in stock"))
        pass(12)
        request("/paper buy ACME 10 USD 20")
        request("/paper sell ACME 4 USD 23")
        val position = request("/paper position ACME at 22")
        assertEquals("12.00", position.grid().first().value("realized"))
        assertTrue(position.value("text").contains("unrealized USD 12.00"))
        pass(13)
        assertEquals(4, request("/checkapps").grid().size)
        assertTrue(request("/broker").value("text").contains("Alpaca paper"))
        val market = request("/market BTCUSDT H1")
        assertTrue(market.value("text").contains("Latest available candle"))
        assertTrue(market.grid().first().value("close").toDouble() > 0)
        pass(14)
    }
}
